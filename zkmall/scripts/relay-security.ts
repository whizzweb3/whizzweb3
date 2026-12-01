/**
 * LOCAL ANVIL relay security tests. Runs the real relay pipeline in-process against Anvil
 * (requires scripts/local-up.sh to have run). Usage: npx tsx scripts/relay-security.ts
 */
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { createPublicClient, createWalletClient, http, parseUnits, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { b64decode, b64encode, encryptForRelay, envelopeAad } from "../lib/crypto";
import { spawn } from "node:child_process";
import { startShim } from "./lib/upstash-shim";
import { intentDomain, intentTypes, serializeIntent, settlementAbi } from "../lib/intent";

for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m) process.env[m[1]] = m[2];
}
const env = { ...process.env };
const OWNER = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const A = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const B = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");
const D = privateKeyToAccount("0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a"); // anvil #4, holds no tokens
const pub = createPublicClient({ chain: foundry, transport: http() });
const erc20 = [{ type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "s", type: "address" }, { name: "v", type: "uint256" }], outputs: [{ type: "bool" }] }] as const;

const settlement = env.SETTLEMENT_ADDRESS as Address;
const token = JSON.parse(env.SUPPORTED_TOKENS!)[0].address as Address;
const chainId = Number(env.CHAIN_ID);
const aad = envelopeAad(chainId, settlement);

async function relay() {
  const m = await import("../lib/server/relay");
  m.resetRelayState(); // fresh relay config + counters per scenario
  return m;
}

async function signed(signer = A, over: Partial<Record<string, any>> = {}) {
  const nonce = await pub.readContract({ address: settlement, abi: settlementAbi, functionName: "nonces", args: [signer.address] });
  const intent = { signer: signer.address, token, recipient: B.address === signer.address ? A.address : B.address, amount: parseUnits("1", 18), nonce, deadline: BigInt(Math.floor(Date.now() / 1000) + 600), ...over };
  const signature = await signer.signTypedData({ domain: intentDomain(chainId, settlement), types: intentTypes, primaryType: "TransferIntent", message: intent });
  return { intent, signature };
}
const seal = (p: any, a = aad, pk = pubKey) => encryptForRelay(JSON.stringify({ intent: serializeIntent(p.intent), signature: p.signature }), pk, a);
let pubKey = "";

const results: [string, boolean, string][] = [];
async function expectCode(name: string, code: string, fn: () => Promise<unknown>) {
  try { await fn(); results.push([name, false, "no error"]); }
  catch (e: any) { results.push([name, e.code === code, `${e.code}: ${e.message}`]); }
}

const REDIS = process.env.RELAY_TEST_STORE === "redis";

async function main() {
  let stopRedis = () => {};
  if (REDIS) {
    // Production store code path: local redis-server behind the Upstash REST shim.
    const port = 6490 + Math.floor(Math.random() * 100);
    const proc = spawn("redis-server", ["--port", String(port), "--save", "", "--appendonly", "no"], { stdio: "ignore" });
    await new Promise((r) => setTimeout(r, 400));
    const shim = await startShim(port, "relay-test-token");
    Object.assign(env, { UPSTASH_REDIS_REST_URL: shim.url, UPSTASH_REDIS_REST_TOKEN: "relay-test-token" });
    stopRedis = () => { shim.server.close(); shim.conn.close(); proc.kill(); };
  }
  console.log(`store backend: ${REDIS ? "redis (Upstash REST shim -> local redis-server)" : "memory"}`);
  Object.assign(process.env, env);
  let r = await relay();
  const ctx = await r.getCtx();
  pubKey = b64encode(ctx.enc.publicRaw);
  const go = (b: unknown) => r.relayEncryptedIntent(b);
  // Wallet A approves the settlement contract (user-paid, one-time) so happy-path cases can settle.
  await pub.waitForTransactionReceipt({ hash: await createWalletClient({ chain: foundry, transport: http(), account: A }).writeContract({ address: token, abi: erc20, functionName: "approve", args: [settlement, parseUnits("1000000", 18)] }) });
  // Wallet B holds tokens but grants NO allowance, so the "insufficient allowance" case is isolated.
  await pub.waitForTransactionReceipt({ hash: await createWalletClient({ chain: foundry, transport: http(), account: A }).writeContract({ address: token, abi: [{ type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "v", type: "uint256" }], outputs: [{ type: "bool" }] }], functionName: "transfer", args: [B.address, parseUnits("5", 18)] }) });

  await expectCode("invalid encrypted payload (not an envelope)", "invalid_payload", () => go({ hello: "world" }));
  await expectCode("garbage ciphertext", "decryption_failed", () => go({ v: 1, alg: "ECDH-P256+HKDF-SHA256+A256GCM", epk: "AA==", iv: "AA==", ct: "AA==" }));
  {
    const env1 = await seal(await signed());
    const ct = b64decode(env1.ct); ct[5] ^= 0x01;
    await expectCode("tampered ciphertext (1 bit flipped)", "decryption_failed", () => go({ ...env1, ct: b64encode(ct) }));
    const iv = b64decode(env1.iv); iv[0] ^= 0xff;
    await expectCode("tampered IV", "decryption_failed", () => go({ ...env1, iv: b64encode(iv) }));
  }
  await expectCode("envelope bound to another chain (AAD)", "decryption_failed", async () => go(await seal(await signed(), envelopeAad(99901, settlement))));
  await expectCode("envelope bound to another contract (AAD)", "decryption_failed", async () => go(await seal(await signed(), envelopeAad(chainId, token))));
  {
    const other = await import("../lib/crypto").then((m) => m.generateRelayKeyPair());
    await expectCode("envelope encrypted to a different relay key", "decryption_failed", async () => go(await seal(await signed(), aad, other.publicRaw)));
  }
  await expectCode("invalid signature (signed by another key)", "invalid_signature", async () => {
    const p = await signed(); p.signature = (await signed(D, { signer: A.address })).signature; return go(await seal(p));
  });
  await expectCode("modified amount after signing", "invalid_signature", async () => { const p = await signed(); p.intent.amount = parseUnits("999", 18); return go(await seal(p)); });
  await expectCode("modified recipient after signing", "invalid_signature", async () => { const p = await signed(); p.intent.recipient = D.address; return go(await seal(p)); });
  await expectCode("expired intent", "expired", async () => go(await seal(await signed(A, { deadline: BigInt(Math.floor(Date.now() / 1000) - 5) }))));
  await expectCode("deadline beyond relay policy", "deadline_too_far", async () => go(await seal(await signed(A, { deadline: BigInt(Math.floor(Date.now() / 1000) + 86400) }))));
  await expectCode("unsupported token", "unsupported_token", async () => go(await seal(await signed(A, { token: settlement }))));
  await expectCode("zero amount", "zero_amount", async () => go(await seal(await signed(A, { amount: 0n }))));
  await expectCode("per-transfer limit", "limit_exceeded", async () => go(await seal(await signed(A, { amount: parseUnits("10001", 18) }))));
  await expectCode("self-transfer recipient", "invalid_recipient", async () => go(await seal(await signed(A, { recipient: A.address }))));
  await expectCode("insufficient balance", "insufficient_balance", async () => go(await seal(await signed(D, { recipient: B.address }))));
  await expectCode("insufficient allowance", "insufficient_allowance", async () => go(await seal(await signed(B, { recipient: A.address }))));

  // Duplicate in-flight submission: two concurrent sends of the same intent -> one tx.
  {
    const p = await signed();
    const [x, y] = await Promise.all([go(await seal(p)), go(await seal(p))]);
    results.push(["concurrent duplicate -> single tx", x.txHash === y.txHash && (x.duplicate || y.duplicate), `${x.txHash}`]);
    const recs = await r.getRelayRecords(10);
    const rec = recs.find((q) => q.intentHash === x.intentHash);
    results.push(["tx tracked: record confirmed with tx hash and gas", rec?.status === "confirmed" && rec.txHash === x.txHash && !!rec.gasUsed, `${rec?.status} gasUsed=${rec?.gasUsed}`]);
    // Relay restart (fresh process state). Redis: dedupe persists -> same tx. Memory: on-chain nonce still blocks.
    r = await relay();
    if (REDIS) {
      const z = await r.relayEncryptedIntent(await seal(p));
      results.push(["dedupe survives relay restart (persistent store)", z.duplicate && z.txHash === x.txHash, `${z.txHash}`]);
    } else {
      await expectCode("replay after restart blocked by on-chain nonce", "bad_nonce", async () => r.relayEncryptedIntent(await seal(p)));
    }
  }

  // Runs after a confirmed settlement above, so nonce 0 is guaranteed consumed (also on a fresh chain).
  await expectCode("stale nonce (replay of used nonce)", "bad_nonce", async () => { const p = await signed(); p.intent.nonce = 0n; p.signature = (await signed(A, { nonce: 0n })).signature; return r.relayEncryptedIntent(await seal(p)); });

  // Gas expenditure caps.
  Object.assign(process.env, env, { MAX_GAS_PER_TX: "50000" });
  r = await relay();
  await expectCode("per-tx gas cap", "gas_limit", async () => r.relayEncryptedIntent(await seal(await signed())));
  Object.assign(process.env, env, { DAILY_GAS_BUDGET_WEI: "1000" });
  r = await relay();
  await expectCode("daily gas budget", "budget_exhausted", async () => r.relayEncryptedIntent(await seal(await signed())));
  Object.assign(process.env, env, { MAX_GAS_PRICE_WEI: "1" });
  r = await relay();
  await expectCode("gas price cap", "gas_price", async () => r.relayEncryptedIntent(await seal(await signed())));
  Object.assign(process.env, env, { RELAY_ALLOWED_SIGNERS: B.address });
  r = await relay();
  await expectCode("signer allowlist", "signer_not_allowed", async () => r.relayEncryptedIntent(await seal(await signed())));

  // Production gates (fail closed on non-local chains).
  const gate = async (name: string, over: Record<string, string>, expect: string) => {
    for (const k of ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN", "RELAY_ALLOWED_SIGNERS", "RELAY_SUBMIT_ENABLED"]) delete process.env[k];
    Object.assign(process.env, env, { CHAIN_IS_LOCAL: "false" }, over);
    for (const [k, v] of Object.entries(over)) if (v === "") delete process.env[k];
    r = await relay();
    try { await r.relayEncryptedIntent(await seal(await signed())); results.push([name, false, "no error"]); }
    catch (e: any) { results.push([name, (e.code ?? e.message).includes(expect), e.code ?? e.message]); }
  };
  await gate("prod gate: no persistent store -> refuse to start", { UPSTASH_REDIS_REST_URL: "", UPSTASH_REDIS_REST_TOKEN: "", RELAY_ALLOWED_SIGNERS: A.address }, "requires UPSTASH");
  await gate("prod gate: empty signer allowlist -> refuse to start", { UPSTASH_REDIS_REST_URL: "http://127.0.0.1:1", UPSTASH_REDIS_REST_TOKEN: "x", RELAY_ALLOWED_SIGNERS: "" }, "requires RELAY_ALLOWED_SIGNERS");
  if (REDIS) await gate("prod gate: submissions off unless RELAY_SUBMIT_ENABLED=true", { RELAY_ALLOWED_SIGNERS: A.address }, "relay_disabled");
  else await gate("prod gate: unreachable store -> refuse to start", { UPSTASH_REDIS_REST_URL: "http://127.0.0.1:1", UPSTASH_REDIS_REST_TOKEN: "x", RELAY_ALLOWED_SIGNERS: A.address }, "store");
  for (const k of ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "RELAY_ALLOWED_SIGNERS", "RELAY_SUBMIT_ENABLED"]) delete process.env[k];

  // Failed transaction handling: token whose transferFrom returns false. Pre-checks pass, simulation must stop it.
  const out = execSync(`forge create contracts/test/mocks/FalseReturnToken.sol:FalseReturnToken --broadcast --offline --rpc-url ${env.RPC_URL} --private-key ${OWNER} --constructor-args ${A.address}`).toString();
  const bad = out.match(/Deployed to: (0x[0-9a-fA-F]{40})/)![1] as Address;
  const owner = createWalletClient({ chain: foundry, transport: http(), account: privateKeyToAccount(OWNER) });
  await pub.waitForTransactionReceipt({ hash: await owner.writeContract({ address: settlement, abi: [{ type: "function", name: "setTokenSupport", stateMutability: "nonpayable", inputs: [{ name: "t", type: "address" }, { name: "s", type: "bool" }], outputs: [] }], functionName: "setTokenSupport", args: [bad, true] }) });
  const wa = createWalletClient({ chain: foundry, transport: http(), account: A });
  await pub.waitForTransactionReceipt({ hash: await wa.writeContract({ address: bad, abi: erc20, functionName: "approve", args: [settlement, parseUnits("100", 18)] }) });
  Object.assign(process.env, env, { SUPPORTED_TOKENS: JSON.stringify([...JSON.parse(env.SUPPORTED_TOKENS!), { address: bad, symbol: "FALSE", decimals: 18, maxTransfer: "1000000000000000000000" }]) });
  r = await relay();
  const relayerBefore = await pub.getBalance({ address: (await r.getCtx()).cfg.relayerAccount.address });
  await expectCode("failing transfer caught by simulation (no broadcast)", "simulation_failed", async () => r.relayEncryptedIntent(await seal(await signed(A, { token: bad }))));
  const relayerAfter = await pub.getBalance({ address: (await r.getCtx()).cfg.relayerAccount.address });
  results.push(["relayer spent no gas on rejected tx", relayerBefore === relayerAfter, `${relayerBefore - relayerAfter} wei`]);
  await pub.waitForTransactionReceipt({ hash: await owner.writeContract({ address: settlement, abi: [{ type: "function", name: "setTokenSupport", stateMutability: "nonpayable", inputs: [{ name: "t", type: "address" }, { name: "s", type: "bool" }], outputs: [] }], functionName: "setTokenSupport", args: [bad, false] }) });

  console.log("== Relay security tests (LOCAL ANVIL) ==");
  for (const [n, ok, d] of results) console.log(`${ok ? "PASS" : "FAIL"}  ${n}  — ${d}`);
  const failed = results.filter((x) => !x[1]).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  stopRedis();
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
