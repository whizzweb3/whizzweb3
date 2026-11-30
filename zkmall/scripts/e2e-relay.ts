/**
 * LOCAL ANVIL END-TO-END PROOF. Talks to the running Next.js relay over HTTP.
 * Wallet A (anvil #1) owns tokens, Wallet B (anvil #2) receives, Wallet C (anvil #3) is the relayer.
 * Usage: npx tsx scripts/e2e-relay.ts [baseUrl]
 */
import { createPublicClient, createWalletClient, http, formatEther, formatUnits, parseUnits, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { encryptForRelay, envelopeAad } from "../lib/crypto";
import { intentDomain, intentTypes, serializeIntent, settlementAbi, type PublicRelayConfig } from "../lib/intent";

const BASE = process.argv[2] ?? "http://localhost:3000";
// Defaults are Anvil dev accounts; E2E_* env vars point the same test at a real testnet.
const A = privateKeyToAccount((process.env.E2E_WALLET_A_KEY ?? "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d") as Hex);
const B = privateKeyToAccount((process.env.E2E_WALLET_B_KEY ?? "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a") as Hex);
const chain = process.env.E2E_RPC_URL ? { ...foundry, id: Number(process.env.E2E_CHAIN_ID), name: "e2e", rpcUrls: { default: { http: [process.env.E2E_RPC_URL] } } } : foundry;
const erc20 = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "s", type: "address" }, { name: "v", type: "uint256" }], outputs: [{ type: "bool" }] },
] as const;

const pub = createPublicClient({ chain, transport: http() });
const walletA = createWalletClient({ chain, transport: http(), account: A });

async function post(body: unknown) {
  const r = await fetch(`${BASE}/api/relay/submit`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() };
}

async function main() {
  const cfg: PublicRelayConfig = await (await fetch(`${BASE}/api/relay/config`)).json();
  const token = cfg.tokens[0];
  const C = cfg.relayer;
  console.log(cfg.isLocal ? "== LOCAL ANVIL TEST" : "== TESTNET TEST", "(chain", cfg.chainId, ") ==");
  console.log({ settlement: cfg.settlement, token: token.address, walletA: A.address, walletB: B.address, walletC_relayer: C });

  const snap = async () => ({
    A_tok: formatUnits(await pub.readContract({ address: token.address, abi: erc20, functionName: "balanceOf", args: [A.address] }), 18),
    B_tok: formatUnits(await pub.readContract({ address: token.address, abi: erc20, functionName: "balanceOf", args: [B.address] }), 18),
    A_eth: await pub.getBalance({ address: A.address }),
    C_eth: await pub.getBalance({ address: C }),
  });

  // Step 2: Wallet A approves (one-time, A pays gas for this separate tx).
  const approveHash = await walletA.writeContract({ address: token.address, abi: erc20, functionName: "approve", args: [cfg.settlement, parseUnits("1000", 18)] });
  const approveRcpt = await pub.waitForTransactionReceipt({ hash: approveHash });
  console.log("approve tx (paid by A):", approveHash, "status", approveRcpt.status);

  const before = await snap();
  const amount = parseUnits("42.5", 18);
  const nonce = await pub.readContract({ address: cfg.settlement, abi: settlementAbi, functionName: "nonces", args: [A.address] });
  const intent = { signer: A.address, token: token.address, recipient: B.address, amount, nonce, deadline: BigInt(Math.floor(Date.now() / 1000) + 600) };
  // Step 3: A signs EIP-712 intent (off-chain, no gas).
  const signature = await A.signTypedData({ domain: intentDomain(cfg.chainId, cfg.settlement), types: intentTypes, primaryType: "TransferIntent", message: intent });
  // Step 4: client-side hybrid encryption.
  const envelope = await encryptForRelay(JSON.stringify({ intent: serializeIntent(intent), signature }), cfg.encryptionPublicKey, envelopeAad(cfg.chainId, cfg.settlement));
  console.log("encrypted envelope (ciphertext only, first 48 chars):", envelope.ct.slice(0, 48) + "…");
  if (envelope.ct.includes(B.address.slice(2)) || JSON.stringify(envelope).includes(B.address)) throw new Error("plaintext leaked");

  // Steps 5-6: relay decrypts, validates, simulates, broadcasts from C.
  const res = await post(envelope);
  console.log("relay response:", res.status, res.json);
  if (res.json.status !== "confirmed") throw new Error("relay failed");
  const tx = await pub.getTransaction({ hash: res.json.txHash });
  const rcpt = await pub.getTransactionReceipt({ hash: res.json.txHash });
  const after = await snap();

  console.log("settlement gas: gasUsed", rcpt.gasUsed, "effectiveGasPrice", rcpt.effectiveGasPrice, "fee wei", rcpt.gasUsed * rcpt.effectiveGasPrice, "gasUsedForL1", (rcpt as any).gasUsedForL1);
  console.log("settlement tx:", rcpt.transactionHash, "block", rcpt.blockNumber, "status", rcpt.status, "gasUsed", rcpt.gasUsed, "from", tx.from);
  console.log("before:", { ...before, A_eth: formatEther(before.A_eth), C_eth: formatEther(before.C_eth) });
  console.log("after: ", { ...after, A_eth: formatEther(after.A_eth), C_eth: formatEther(after.C_eth) });
  const gasCost = rcpt.gasUsed * rcpt.effectiveGasPrice;
  const checks = {
    "B received 42.5": Number(after.B_tok) - Number(before.B_tok) === 42.5,
    "A debited 42.5": Number(before.A_tok) - Number(after.A_tok) === 42.5,
    "tx sender is relayer C": tx.from.toLowerCase() === C.toLowerCase(),
    "C paid exactly gasUsed*price": before.C_eth - after.C_eth === gasCost,
    "A native balance unchanged": before.A_eth === after.A_eth,
  };

  // Step 10: replay — identical envelope (dedup returns original, no new tx), then fresh envelope of same signed intent.
  const dup = await post(envelope);
  console.log("duplicate submission:", dup.status, dup.json);
  const reEnvelope = await encryptForRelay(JSON.stringify({ intent: serializeIntent(intent), signature }), cfg.encryptionPublicKey, envelopeAad(cfg.chainId, cfg.settlement));
  // Clear dedup cache path is in-memory; force a direct on-chain replay attempt too:
  let onchainReplay = "not reverted";
  try {
    await pub.simulateContract({ account: C, address: cfg.settlement, abi: settlementAbi, functionName: "settle", args: [intent, signature as Hex] });
  } catch (e: any) { const r = e.walk?.((x: any) => x?.data?.errorName); onchainReplay = r?.data?.errorName ?? e.shortMessage; }
  console.log("direct on-chain replay simulation:", onchainReplay.split("\n")[0]);
  const replay = await post(reEnvelope);
  console.log("re-encrypted replay:", replay.status, replay.json);
  const final = await snap();
  Object.assign(checks, {
    "duplicate returns original tx, no new tx": dup.json.txHash === res.json.txHash && dup.json.duplicate === true,
    "on-chain replay reverts": /InvalidAccountNonce/.test(onchainReplay),
    "B balance unchanged after replays": final.B_tok === after.B_tok,
  });
  console.table(checks);
  if (!Object.values(checks).every(Boolean)) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
