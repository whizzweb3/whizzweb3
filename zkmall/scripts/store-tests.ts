/**
 * Relay store tests: atomicity, persistence, locking, finalize-once. Runs against both backends.
 * Redis backend = local redis-server behind an Upstash-REST shim (same code path as production).
 * Usage: npx tsx scripts/store-tests.ts   (needs redis-server on PATH)
 */
import { spawn } from "node:child_process";
import { MemoryStore, RedisStore, type RelayStore } from "../lib/server/store";
import { startShim } from "./lib/upstash-shim";

const results: [string, boolean, string][] = [];
const check = (n: string, ok: boolean, d = "") => results.push([n, ok, d]);
const HOUR = 3_600_000;

async function suite(label: string, make: () => RelayStore, restart?: () => RelayStore) {
  const s = make();
  const day = `t-${label}`;
  const now = Date.now();
  const rs = await Promise.all(Array.from({ length: 50 }, (_, i) => s.reserve({ signer: "0xA", member: `m${i}`, nowMs: now, windowMs: HOUR, limit: 20, day, costGwei: 1n, budgetGwei: 1_000_000n })));
  const okCount = rs.filter((r) => r === "ok").length;
  check(`${label}: 50 concurrent reserves, limit 20 -> exactly 20 ok`, okCount === 20, `${okCount} ok`);

  const bs = await Promise.all(Array.from({ length: 40 }, (_, i) => s.reserve({ signer: `0xS${i}`, member: "x", nowMs: now, windowMs: HOUR, limit: 99, day: day + "b", costGwei: 7n, budgetGwei: 100n })));
  const spent = await s.getSpendGwei(day + "b");
  check(`${label}: 40 concurrent budget reserves of 7 vs cap 100 -> 14 ok, spend 98`, bs.filter((r) => r === "ok").length === 14 && spent === 98n, `spent=${spent}`);

  await s.unreserve("0xS0", "x", day + "b", 7n);
  check(`${label}: unreserve refunds budget`, (await s.getSpendGwei(day + "b")) === 91n);
  check(`${label}: unreserve frees rate slot`, (await s.rateCount("0xS0", Date.now(), HOUR)) === 0);

  const old = await s.reserve({ signer: "0xW", member: "old", nowMs: now - HOUR - 5, windowMs: HOUR, limit: 1, day: day + "w", costGwei: 0n, budgetGwei: 10n });
  const fresh = await s.reserve({ signer: "0xW", member: "new", nowMs: now, windowMs: HOUR, limit: 1, day: day + "w", costGwei: 0n, budgetGwei: 10n });
  check(`${label}: sliding window drops entries older than 1h`, old === "ok" && fresh === "ok");

  const cs = await Promise.all(Array.from({ length: 25 }, () => s.claimIntent("0xh1", { signer: "0xA" }, 600)));
  check(`${label}: 25 concurrent claims of one intent -> 1 winner`, cs.filter((c) => c === null).length === 1);

  await s.updateIntent("0xh1", { status: "submitted", txHash: "0xTT", reservedGwei: "50", day: day + "f" }, 3600);
  check(`${label}: tx hash -> intent index`, (await s.intentByTx("0xtt")) === "0xh1");
  const f = await Promise.all([s.finalizeIntent("0xh1", { status: "confirmed", gasUsed: "1" }, -20n), s.finalizeIntent("0xh1", { status: "confirmed" }, -20n)]);
  check(`${label}: finalize applied exactly once`, f.filter(Boolean).length === 1 && (await s.getSpendGwei(day + "f")) === -20n);
  check(`${label}: record status confirmed`, (await s.getIntent("0xh1"))?.status === "confirmed");
  check(`${label}: recent() lists tracked tx`, (await s.recent(10)).some((r) => r.intentHash === "0xh1"));

  await s.claimIntent("0xh2", {}, 600);
  await s.releaseIntent("0xh2");
  check(`${label}: released intent can be re-claimed`, (await s.claimIntent("0xh2", {}, 600)) === null);

  let active = 0, maxActive = 0;
  await Promise.all(Array.from({ length: 8 }, () => s.withLock("relayer", async () => {
    active++; maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, 30));
    active--;
  })));
  check(`${label}: lock serializes 8 concurrent holders`, maxActive === 1, `max concurrent=${maxActive}`);

  if (restart) {
    const s2 = restart();
    const ok = (await s2.claimIntent("0xh1", {}, 600))?.status === "confirmed" && (await s2.getSpendGwei(day + "b")) === 91n && (await s2.rateCount("0xA", Date.now(), HOUR)) === 20;
    check(`${label}: state survives restart (dedupe, spend, rate)`, ok);
  }
}

async function main() {
  await suite("memory", () => new MemoryStore());
  const port = 6390 + Math.floor(Math.random() * 100);
  const redis = spawn("redis-server", ["--port", String(port), "--save", "", "--appendonly", "no"], { stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 400));
  const token = "test-token";
  const shim = await startShim(port, token);
  const ns = `test:${Date.now()}`;
  await suite("redis", () => new RedisStore(shim.url, token, ns), () => new RedisStore(shim.url, token, ns));

  const bad = await new RedisStore(shim.url, "wrong", ns).reserve({ signer: "a", member: "b", nowMs: 0, windowMs: 1, limit: 1, day: "d", costGwei: 0n, budgetGwei: 1n }).then(() => "no error", (e) => e.message);
  check("redis: bad token -> error (fail closed)", bad.includes("Unauthorized"), bad);
  const down = await new RedisStore("http://127.0.0.1:1", token, ns).ping().then(() => "no error", () => "error");
  check("redis: unreachable store -> error (fail closed)", down === "error");
  shim.server.close(); shim.conn.close(); redis.kill();

  console.log("== Relay store tests ==");
  for (const [n, ok, d] of results) console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d ? `  — ${d}` : ""}`);
  const failed = results.filter((x) => !x[1]).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
