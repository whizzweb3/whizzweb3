import {
  BaseError, ContractFunctionRevertedError, createPublicClient, createWalletClient, getAddress, hashTypedData,
  http, isAddress, isHex, verifyTypedData, defineChain, type Address, type Hex,
} from "viem";
import { decryptEnvelope, envelopeAad, importRelayPrivateKey, type EncryptedEnvelope } from "../crypto";
import { intentDomain, intentTypes, settlementAbi, type TransferIntent } from "../intent";
import { loadServerConfig, type ServerConfig } from "./config";
import { MemoryStore, RedisStore, type RelayStore, type TxRecord } from "./store";

const erc20Abi = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ name: "o", type: "address" }, { name: "s", type: "address" }], outputs: [{ type: "uint256" }] },
] as const;

export class RelayError extends Error {
  constructor(public code: string, message: string, public httpStatus = 400) { super(message); }
}

export type RelayResult = {
  status: "confirmed" | "submitted";
  duplicate: boolean;
  intentHash: Hex;
  txHash: Hex;
  blockNumber?: string;
  gasUsed?: string;
  relayer: Address;
};

type Ctx = {
  cfg: ServerConfig;
  publicClient: ReturnType<typeof createPublicClient>;
  walletClient: ReturnType<typeof createWalletClient>;
  enc: { key: CryptoKey; publicRaw: Uint8Array<ArrayBuffer> };
  store: RelayStore;
};

// Process-local cache only (config, clients, in-flight promises). All security state lives in the store.
type State = { ctx: Promise<Ctx> | null; inflight: Map<string, Promise<RelayResult>> };
const fresh = (): State => ({ ctx: null, inflight: new Map() });
const g = globalThis as unknown as { __zkmall?: State };
const S = (): State => (g.__zkmall ??= fresh());
/** Test hook: drop cached config, clients and (memory) store so new env values apply. */
export function resetRelayState() { g.__zkmall = fresh(); }

export function getCtx(): Promise<Ctx> {
  const state = S();
  state.ctx ??= (async () => {
    const cfg = loadServerConfig();
    const chain = defineChain({ id: cfg.chainId, name: cfg.chainName, nativeCurrency: { name: "Native", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [cfg.rpcUrl] } } });
    const publicClient = createPublicClient({ chain, transport: http(cfg.rpcUrl) });
    const walletClient = createWalletClient({ chain, transport: http(cfg.rpcUrl), account: cfg.relayerAccount });
    const onChainId = await publicClient.getChainId();
    if (onChainId !== cfg.chainId) throw new Error(`RPC chain ${onChainId} != configured ${cfg.chainId}`);
    const ns = `zkmall:${cfg.chainId}:${cfg.settlement.toLowerCase()}`;
    const store: RelayStore = cfg.store.url ? new RedisStore(cfg.store.url, cfg.store.token, ns) : new MemoryStore();
    if (!(await store.ping().catch(() => false))) throw new Error("Relay store unreachable");
    return { cfg, publicClient, walletClient, enc: await importRelayPrivateKey(cfg.encPrivateKey), store } as Ctx;
  })().catch((e) => { state.ctx = null; throw e; });
  return state.ctx;
}

const GWEI = 1_000_000_000n;
const ceilGwei = (wei: bigint) => (wei + GWEI - 1n) / GWEI;
const HOUR = 3_600_000;
const PROCESSING_TTL = 600, RECORD_TTL = 30 * 86400;

const DEC = /^[0-9]{1,78}$/;

function parsePayload(raw: string): { intent: TransferIntent; signature: Hex } {
  let p: any;
  try { p = JSON.parse(raw); } catch { throw new RelayError("invalid_payload", "Decrypted payload is not JSON"); }
  const i = p?.intent;
  if (!i || typeof p.signature !== "string" || !isHex(p.signature) || p.signature.length !== 132) throw new RelayError("invalid_payload", "Malformed intent or signature");
  for (const k of ["signer", "token", "recipient"]) if (typeof i[k] !== "string" || !isAddress(i[k])) throw new RelayError("invalid_payload", `Invalid ${k}`);
  for (const k of ["amount", "nonce", "deadline"]) if (typeof i[k] !== "string" || !DEC.test(i[k])) throw new RelayError("invalid_payload", `Invalid ${k}`);
  return {
    intent: { signer: getAddress(i.signer), token: getAddress(i.token), recipient: getAddress(i.recipient), amount: BigInt(i.amount), nonce: BigInt(i.nonce), deadline: BigInt(i.deadline) },
    signature: p.signature as Hex,
  };
}

function isEnvelope(e: any): e is EncryptedEnvelope {
  return e && e.v === 1 && e.alg === "ECDH-P256+HKDF-SHA256+A256GCM" && [e.epk, e.iv, e.ct].every((x) => typeof x === "string" && x.length < 8192);
}

function decodeRevert(err: unknown): string {
  if (err instanceof BaseError) {
    const r = err.walk((e) => e instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (r?.data?.errorName) return r.data.errorName;
    return err.shortMessage;
  }
  return "unknown error";
}

function toResult(r: TxRecord, relayer: Address, duplicate: boolean): RelayResult {
  return {
    status: r.status === "confirmed" ? "confirmed" : "submitted", duplicate, intentHash: r.intentHash as Hex, txHash: r.txHash as Hex,
    blockNumber: r.blockNumber, gasUsed: r.gasUsed, relayer,
  };
}

/** Another request (possibly another instance) owns this intent: wait for its outcome. */
async function awaitExisting(ctx: Ctx, intentHash: Hex, first: TxRecord): Promise<RelayResult> {
  const local = S().inflight.get(intentHash);
  if (local) return { ...(await local), duplicate: true };
  let rec: TxRecord | null = first;
  for (let i = 0; i < 240 && rec; i++) {
    if (rec.status === "failed") throw new RelayError("reverted", `Transaction reverted on-chain: ${rec.txHash}`, 502);
    if (rec.txHash) return toResult(rec, ctx.cfg.relayerAccount.address, true);
    await new Promise((r) => setTimeout(r, 250));
    rec = await ctx.store.getIntent(intentHash);
  }
  throw new RelayError("in_progress", "This intent is already being processed or its earlier attempt failed; retry shortly", 409);
}

/** Full relay pipeline: decrypt -> validate -> claim -> simulate -> gas policy -> atomic reserve -> broadcast -> track. */
export async function relayEncryptedIntent(body: unknown): Promise<RelayResult> {
  const ctx = await getCtx();
  const { cfg, publicClient, walletClient, store } = ctx;
  if (!cfg.isLocal && !cfg.submitEnabled) throw new RelayError("relay_disabled", "Relay submissions are disabled on this deployment", 503);

  if (!isEnvelope(body)) throw new RelayError("invalid_payload", "Request is not a valid encrypted envelope");
  let plaintext: string;
  try {
    plaintext = await decryptEnvelope(body, ctx.enc.key, ctx.enc.publicRaw, envelopeAad(cfg.chainId, cfg.settlement));
  } catch {
    throw new RelayError("decryption_failed", "Envelope could not be authenticated or decrypted");
  }
  const { intent, signature } = parsePayload(plaintext);
  plaintext = "";

  const token = cfg.tokens.find((t) => t.address === intent.token);
  if (!token) throw new RelayError("unsupported_token", "Token is not supported by this relay");
  if (intent.amount === 0n) throw new RelayError("zero_amount", "Amount must be greater than zero");
  if (intent.amount > token.maxTransfer) throw new RelayError("limit_exceeded", "Amount exceeds the relay's per-transfer limit");
  if ([cfg.settlement, intent.signer, "0x0000000000000000000000000000000000000000"].includes(intent.recipient)) throw new RelayError("invalid_recipient", "Invalid recipient");
  const now = BigInt(Math.floor(Date.now() / 1000));
  if (intent.deadline <= now) throw new RelayError("expired", "Intent has expired");
  if (intent.deadline > now + BigInt(cfg.maxDeadlineSeconds)) throw new RelayError("deadline_too_far", "Deadline is too far in the future");
  if (cfg.allowedSigners.length && !cfg.allowedSigners.includes(intent.signer)) throw new RelayError("signer_not_allowed", "Signer is not on this relay's allowlist", 403);

  const domain = intentDomain(cfg.chainId, cfg.settlement);
  const valid = await verifyTypedData({ address: intent.signer, domain, types: intentTypes, primaryType: "TransferIntent", message: intent, signature }).catch(() => false);
  if (!valid) throw new RelayError("invalid_signature", "Signature does not match the intent");
  const intentHash = hashTypedData({ domain, types: intentTypes, primaryType: "TransferIntent", message: intent });

  // Duplicate suppression (persistent): identical signed intent returns the original outcome.
  const seen = await store.getIntent(intentHash);
  if (seen) return awaitExisting(ctx, intentHash, seen);
  // Fast-fail rate check; the binding check is the atomic reserve below.
  if ((await store.rateCount(intent.signer, Date.now(), HOUR)) >= cfg.perSignerPerHour) throw new RelayError("rate_limited", "Too many intents for this signer; try later", 429);

  const claimed = await store.claimIntent(intentHash, { signer: intent.signer, recipient: intent.recipient, token: intent.token, amount: intent.amount.toString() }, PROCESSING_TTL);
  if (claimed) return awaitExisting(ctx, intentHash, claimed);

  const run = async (): Promise<RelayResult> => {
    let reservation: { day: string; costGwei: bigint } | null = null;
    let txHash: Hex | null = null;
    try {
      const [nonce, balance, allowance, supported] = await Promise.all([
        publicClient.readContract({ address: cfg.settlement, abi: settlementAbi, functionName: "nonces", args: [intent.signer] }),
        publicClient.readContract({ address: intent.token, abi: erc20Abi, functionName: "balanceOf", args: [intent.signer] }),
        publicClient.readContract({ address: intent.token, abi: erc20Abi, functionName: "allowance", args: [intent.signer, cfg.settlement] }),
        publicClient.readContract({ address: cfg.settlement, abi: settlementAbi, functionName: "supportedToken", args: [intent.token] }),
      ]);
      if (!supported) throw new RelayError("unsupported_token", "Token is not enabled on the settlement contract");
      if (intent.nonce !== nonce) throw new RelayError("bad_nonce", intent.nonce < nonce ? "Intent nonce already used" : "Intent nonce is ahead of the on-chain nonce");
      if (balance < intent.amount) throw new RelayError("insufficient_balance", "Signer balance is insufficient");
      if (allowance < intent.amount) throw new RelayError("insufficient_allowance", "Signer has not approved enough allowance to the settlement contract");

      let request;
      try {
        ({ request } = await publicClient.simulateContract({ account: cfg.relayerAccount, address: cfg.settlement, abi: settlementAbi, functionName: "settle", args: [intent, signature] }));
      } catch (e) {
        throw new RelayError("simulation_failed", `Simulation reverted: ${decodeRevert(e)}`);
      }
      const gas = await publicClient.estimateContractGas({ account: cfg.relayerAccount, address: cfg.settlement, abi: settlementAbi, functionName: "settle", args: [intent, signature] });
      if (gas > cfg.maxGasPerTx) throw new RelayError("gas_limit", `Estimated gas ${gas} exceeds relay cap ${cfg.maxGasPerTx}`, 422);
      const gasPrice = await publicClient.getGasPrice();
      if (gasPrice > cfg.maxGasPriceWei) throw new RelayError("gas_price", "Network gas price above relay cap; try later", 503);
      const gasLimit = (gas * 12n) / 10n > cfg.maxGasPerTx ? cfg.maxGasPerTx : (gas * 12n) / 10n;
      const costGwei = ceilGwei(gasLimit * gasPrice);
      const day = new Date().toISOString().slice(0, 10);

      // Atomic: sliding-hour rate slot + daily budget reservation in one step.
      const verdict = await store.reserve({ signer: intent.signer, member: intentHash, nowMs: Date.now(), windowMs: HOUR, limit: cfg.perSignerPerHour, day, costGwei, budgetGwei: cfg.dailyGasBudgetWei / GWEI });
      if (verdict === "rate_limited") throw new RelayError("rate_limited", "Too many intents for this signer; try later", 429);
      if (verdict === "budget_exhausted") throw new RelayError("budget_exhausted", "Relay daily gas budget exhausted", 503);
      reservation = { day, costGwei };

      // Serialize broadcasts across instances so the relayer's account nonce never races.
      try {
        txHash = await store.withLock(`relayer:${cfg.relayerAccount.address}`, () =>
          walletClient.writeContract({ ...request, gas: gasLimit, gasPrice, chain: walletClient.chain, account: cfg.relayerAccount } as any));
      } catch (e) {
        throw new RelayError("broadcast_failed", `Broadcast failed: ${decodeRevert(e)}`, 502);
      }
      await store.updateIntent(intentHash, { status: "submitted", txHash, gasLimit: gasLimit.toString(), reservedGwei: costGwei.toString(), day }, RECORD_TTL);
      console.info(`[relay] broadcast intent=${intentHash.slice(0, 10)} tx=${txHash}`);
    } catch (e) {
      if (!txHash) {
        if (reservation) await store.unreserve(intent.signer, intentHash, reservation.day, reservation.costGwei).catch(() => undefined);
        await store.releaseIntent(intentHash).catch(() => undefined); // nothing broadcast: allow a retry
      }
      throw e;
    }

    let receipt;
    try {
      receipt = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: 60_000 });
    } catch {
      return { status: "submitted", duplicate: false, intentHash, txHash, relayer: cfg.relayerAccount.address }; // reconciled by getTxStatus
    }
    await finalize(ctx, intentHash, receipt);
    if (receipt.status !== "success") throw new RelayError("reverted", `Transaction reverted on-chain: ${txHash}`, 502);
    return { status: "confirmed", duplicate: false, intentHash, txHash, blockNumber: receipt.blockNumber.toString(), gasUsed: receipt.gasUsed.toString(), relayer: cfg.relayerAccount.address };
  };

  const p = run();
  S().inflight.set(intentHash, p);
  p.catch(() => undefined).finally(() => S().inflight.delete(intentHash));
  return p;
}

/** Settle the spend reservation to actual cost and record the outcome. Idempotent (once per tx). */
async function finalize(ctx: Ctx, intentHash: Hex, receipt: { status: string; gasUsed: bigint; effectiveGasPrice: bigint; blockNumber: bigint }) {
  const rec = await ctx.store.getIntent(intentHash);
  if (!rec || rec.status !== "submitted") return;
  const delta = ceilGwei(receipt.gasUsed * receipt.effectiveGasPrice) - BigInt(rec.reservedGwei ?? "0");
  await ctx.store.finalizeIntent(intentHash, {
    status: receipt.status === "success" ? "confirmed" : "failed", gasUsed: receipt.gasUsed.toString(), blockNumber: receipt.blockNumber.toString(),
  }, delta);
}

/** Recent relay records (ops/diagnostics; not exposed over HTTP). */
export async function getRelayRecords(limit = 50) { return (await getCtx()).store.recent(limit); }

export async function getTxStatus(hash: Hex) {
  const ctx = await getCtx();
  const receipt = await ctx.publicClient.getTransactionReceipt({ hash }).catch(() => null);
  if (!receipt) return { status: "pending" as const };
  const intentHash = await ctx.store.intentByTx(hash).catch(() => null);
  if (intentHash) await finalize(ctx, intentHash as Hex, receipt).catch(() => undefined);
  return { status: receipt.status === "success" ? ("confirmed" as const) : ("failed" as const), blockNumber: receipt.blockNumber.toString() };
}

export async function getActivity(limit = 50) {
  const { cfg, publicClient } = await getCtx();
  const logs = await publicClient.getContractEvents({ address: cfg.settlement, abi: settlementAbi, eventName: "IntentSettled", fromBlock: cfg.deployBlock, toBlock: "latest" });
  const latest = await publicClient.getBlockNumber();
  const recent = logs.slice(-limit).reverse();
  const blocks = new Map<bigint, bigint>();
  for (const l of recent) if (!blocks.has(l.blockNumber!)) blocks.set(l.blockNumber!, (await publicClient.getBlock({ blockNumber: l.blockNumber! })).timestamp);
  return recent.map((l) => {
    const t = cfg.tokens.find((x) => x.address === getAddress(l.args.token!));
    return {
      txHash: l.transactionHash, blockNumber: l.blockNumber!.toString(), timestamp: Number(blocks.get(l.blockNumber!)),
      confirmations: (latest - l.blockNumber! + 1n).toString(),
      signer: l.args.signer, recipient: l.args.recipient, token: l.args.token, symbol: t?.symbol ?? "?", decimals: t?.decimals ?? 18,
      amount: l.args.amount!.toString(), relayer: l.args.relayer,
    };
  });
}
