/**
 * Connectivity + atomicity check against the REAL hosted Upstash Redis (not the local shim).
 * Uses a disposable namespace and deletes every key it created. Prints no credentials.
 * Env: UPSTASH_REDIS_REST_URL/UPSTASH_REDIS_REST_TOKEN (or Vercel's KV_REST_API_URL/KV_REST_API_TOKEN)
 * Usage: NODE_USE_ENV_PROXY=1 npx tsx scripts/check-hosted-store.ts
 */
import { RedisStore } from "../lib/server/store";

const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;

async function raw(cmd: string[]) {
  const r = await fetch(url!, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(cmd) });
  return (await r.json()).result;
}

async function main() {
  if (!url || !token) { console.error("Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN"); process.exit(2); }
  const ns = `zkmall-healthcheck:${Date.now()}`;
  const s = new RedisStore(url, token, ns);
  const out: [string, boolean, string][] = [];
  const t0 = Date.now(); const pong = await s.ping(); out.push(["PING", pong, `${Date.now() - t0} ms, host ${new URL(url).host}`]);
  const now = Date.now();
  const r = await Promise.all(Array.from({ length: 30 }, (_, i) => s.reserve({ signer: "0xA", member: `m${i}`, nowMs: now, windowMs: 3_600_000, limit: 10, day: "hc", costGwei: 3n, budgetGwei: 1000n })));
  out.push(["Lua EVAL atomic reserve: 30 concurrent, limit 10", r.filter((x) => x === "ok").length === 10, `${r.filter((x) => x === "ok").length} ok`]);
  const c = await Promise.all(Array.from({ length: 10 }, () => s.claimIntent("0xhc", {}, 60)));
  out.push(["atomic claim: 10 concurrent -> 1 winner", c.filter((x) => x === null).length === 1, ""]);
  out.push(["spend counter", (await s.getSpendGwei("hc")) === 30n, String(await s.getSpendGwei("hc"))]);
  let max = 0, act = 0;
  await Promise.all(Array.from({ length: 4 }, () => s.withLock("hc", async () => { act++; max = Math.max(max, act); await new Promise((q) => setTimeout(q, 50)); act--; })));
  out.push(["distributed lock", max === 1, `max concurrent=${max}`]);
  const bad = await new RedisStore(url, "invalid-token", ns).ping().then(() => "accepted", () => "rejected");
  out.push(["invalid token rejected (fail closed)", bad === "rejected", bad]);
  // cleanup
  const keys: string[] = await raw(["KEYS", `${ns}:*`]);
  if (keys.length) await raw(["DEL", ...keys]);
  out.push(["cleanup", ((await raw(["KEYS", `${ns}:*`])) as string[]).length === 0, `${keys.length} keys removed`]);
  for (const [n, ok, d] of out) console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d ? `  — ${d}` : ""}`);
  process.exit(out.every((x) => x[1]) ? 0 : 1);
}
main().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
