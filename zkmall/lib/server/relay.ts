import {
  BaseError, ContractFunctionRevertedError, createPublicClient, createWalletClient, getAddress, hashTypedData,
  http, isAddress, isHex, verifyTypedData, defineChain, type Address, type Hex,
} from "viem";
import { decryptEnvelope, envelopeAad, importRelayPrivateKey, type EncryptedEnvelope } from "../crypto";
import { intentDomain, intentTypes, settlementAbi, type TransferIntent } from "../intent";
import { loadServerConfig, type ServerConfig } from "./config";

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
};

// In-memory state. Single-process local MVP; on-chain nonces remain the real replay protection.
type State = { ctx: Promise<Ctx> | null; byHash: Map<string, Promise<RelayResult>>; signerLog: Map<string, number[]>; spend: { day: string; wei: bigint }; queue: Promise<unknown> };
const fresh = (): State => ({ ctx: null, byHash: new Map(), signerLog: new Map(), spend: { day: "", wei: 0n }, queue: Promise.resolve() });
const g = globalThis as unknown as { __zkmall?: State };
const S = (): State => (g.__zkmall ??= fresh());
/** Test hook: drop cached config and counters so new env values apply. */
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
    return { cfg, publicClient, walletClient, enc: await importRelayPrivateKey(cfg.encPrivateKey) } as Ctx;
  })().catch((e) => { state.ctx = null; throw e; });
  return state.ctx;
}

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

/** Full relay pipeline: decrypt -> validate -> simulate -> gas policy -> broadcast -> confirm. */
export async function relayEncryptedIntent(body: unknown): Promise<RelayResult> {
  const ctx = await getCtx();
  const state = S();
  const { cfg, publicClient, walletClient } = ctx;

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
  if (cfg.allowedSigners.length && !cfg.allowedSigners.includes(intent.signer)) throw new RelayError("signer_not_allowed", "Signer is not on this relay's test allowlist", 403);

  const domain = intentDomain(cfg.chainId, cfg.settlement);
  const valid = await verifyTypedData({ address: intent.signer, domain, types: intentTypes, primaryType: "TransferIntent", message: intent, signature }).catch(() => false);
  if (!valid) throw new RelayError("invalid_signature", "Signature does not match the intent");
  const intentHash = hashTypedData({ domain, types: intentTypes, primaryType: "TransferIntent", message: intent });

  // Duplicate suppression: identical signed intent returns the original outcome.
  const existing = state.byHash.get(intentHash);
  if (existing) return { ...(await existing), duplicate: true };

  // Per-signer rate limit (sliding hour).
  const log: number[] = (state.signerLog.get(intent.signer) ?? []).filter((t: number) => t > Date.now() - 3_600_000);
  if (log.length >= cfg.perSignerPerHour) throw new RelayError("rate_limited", "Too many intents for this signer; try later", 429);

  const run = async (): Promise<RelayResult> => {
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
    const maxCost = gasLimit * gasPrice;
    const day = new Date().toISOString().slice(0, 10);
    if (state.spend.day !== day) state.spend = { day, wei: 0n };
    if (state.spend.wei + maxCost > cfg.dailyGasBudgetWei) throw new RelayError("budget_exhausted", "Relay daily gas budget exhausted", 503);

    state.spend.wei += maxCost; // reserve
    log.push(Date.now());
    state.signerLog.set(intent.signer, log);
    let txHash: Hex;
    try {
      txHash = await walletClient.writeContract({ ...request, gas: gasLimit, gasPrice, chain: walletClient.chain, account: cfg.relayerAccount } as any);
    } catch (e) {
      state.spend.wei -= maxCost;
      throw new RelayError("broadcast_failed", `Broadcast failed: ${decodeRevert(e)}`, 502);
    }
    console.info(`[relay] broadcast intent=${intentHash.slice(0, 10)} tx=${txHash}`);
    try {
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: 60_000 });
      state.spend.wei += receipt.gasUsed * receipt.effectiveGasPrice - maxCost; // settle reservation to actual
      if (receipt.status !== "success") throw new RelayError("reverted", `Transaction reverted on-chain: ${txHash}`, 502);
      return { status: "confirmed", duplicate: false, intentHash, txHash, blockNumber: receipt.blockNumber.toString(), gasUsed: receipt.gasUsed.toString(), relayer: cfg.relayerAccount.address };
    } catch (e) {
      if (e instanceof RelayError) throw e;
      return { status: "submitted", duplicate: false, intentHash, txHash, relayer: cfg.relayerAccount.address };
    }
  };

  // Serialize broadcasts so the relayer's account nonce never races.
  const p: Promise<RelayResult> = state.queue.then(run, run);
  state.queue = p.catch(() => undefined);
  state.byHash.set(intentHash, p);
  p.catch(() => state.byHash.delete(intentHash)); // failed attempts may be retried
  return p;
}

export async function getTxStatus(hash: Hex) {
  const { publicClient } = await getCtx();
  const receipt = await publicClient.getTransactionReceipt({ hash }).catch(() => null);
  if (!receipt) return { status: "pending" as const };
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
