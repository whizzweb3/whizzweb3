/**
 * Relay state store. Two backends with identical semantics:
 *  - "redis": Upstash Redis over its REST API (free tier). Every multi-step check-and-write runs as a
 *    single Lua script, so limits hold across restarts and across serverless instances.
 *  - "memory": single-process, for local Anvil only. Refused on non-local chains (see config).
 * Spend is tracked in gwei (ceil) so Lua number arithmetic stays exact (< 2^53 gwei ≈ 9M native).
 */

export type TxStatus = "processing" | "submitted" | "confirmed" | "failed";
export type TxRecord = {
  intentHash: string; status: TxStatus; signer?: string; recipient?: string; token?: string; amount?: string;
  txHash?: string; gasLimit?: string; reservedGwei?: string; gasUsed?: string; blockNumber?: string;
  day?: string; error?: string; createdAt?: string; updatedAt?: string;
};
export type ReserveArgs = { signer: string; member: string; nowMs: number; windowMs: number; limit: number; day: string; costGwei: bigint; budgetGwei: bigint };
export type ReserveResult = "ok" | "rate_limited" | "budget_exhausted";

export interface RelayStore {
  readonly kind: "redis" | "memory";
  /** Atomically create a "processing" record. Returns null if claimed, else the existing record. */
  claimIntent(hash: string, fields: Partial<TxRecord>, ttlSec: number): Promise<TxRecord | null>;
  getIntent(hash: string): Promise<TxRecord | null>;
  updateIntent(hash: string, fields: Partial<TxRecord>, ttlSec: number): Promise<void>;
  releaseIntent(hash: string): Promise<void>;
  /** Finalize a submitted tx exactly once: set status and settle reserved spend by deltaGwei. */
  finalizeIntent(hash: string, fields: Partial<TxRecord>, deltaGwei: bigint): Promise<boolean>;
  intentByTx(txHash: string): Promise<string | null>;
  rateCount(signer: string, nowMs: number, windowMs: number): Promise<number>;
  reserve(a: ReserveArgs): Promise<ReserveResult>;
  unreserve(signer: string, member: string, day: string, costGwei: bigint): Promise<void>;
  getSpendGwei(day: string): Promise<bigint>;
  recent(limit: number): Promise<TxRecord[]>;
  withLock<T>(name: string, fn: () => Promise<T>): Promise<T>;
  ping(): Promise<boolean>;
}

const INTENT_TTL = 30 * 86400;
const toFlat = (f: Partial<TxRecord>) => Object.entries(f).filter(([, v]) => v !== undefined).flatMap(([k, v]) => [k, String(v)]);
const stamp = <T extends Partial<TxRecord>>(f: T) => ({ ...f, updatedAt: new Date().toISOString() });

// ---------------------------------------------------------------- memory
export class MemoryStore implements RelayStore {
  readonly kind = "memory" as const;
  private intents = new Map<string, { rec: TxRecord; exp: number }>();
  private txIndex = new Map<string, string>();
  private rates = new Map<string, Map<string, number>>();
  private spend = new Map<string, bigint>();
  private locks = new Map<string, Promise<unknown>>();

  private live(hash: string) {
    const e = this.intents.get(hash);
    if (e && e.exp < Date.now()) { this.intents.delete(hash); return undefined; }
    return e;
  }
  async claimIntent(hash: string, fields: Partial<TxRecord>, ttlSec: number) {
    const e = this.live(hash);
    if (e) return { ...e.rec };
    const now = new Date().toISOString();
    this.intents.set(hash, { rec: { ...fields, intentHash: hash, status: "processing", createdAt: now, updatedAt: now }, exp: Date.now() + ttlSec * 1000 });
    return null;
  }
  async getIntent(hash: string) { const e = this.live(hash); return e ? { ...e.rec } : null; }
  async updateIntent(hash: string, fields: Partial<TxRecord>, ttlSec: number) {
    const e = this.live(hash); if (!e) return;
    Object.assign(e.rec, stamp(fields)); e.exp = Date.now() + ttlSec * 1000;
    if (fields.txHash) this.txIndex.set(fields.txHash.toLowerCase(), hash);
  }
  async releaseIntent(hash: string) { this.intents.delete(hash); }
  async finalizeIntent(hash: string, fields: Partial<TxRecord>, deltaGwei: bigint) {
    const e = this.live(hash);
    if (!e || e.rec.status !== "submitted") return false;
    Object.assign(e.rec, stamp(fields));
    const d = e.rec.day!; this.spend.set(d, (this.spend.get(d) ?? 0n) + deltaGwei);
    return true;
  }
  async intentByTx(tx: string) { return this.txIndex.get(tx.toLowerCase()) ?? null; }
  private window(signer: string, nowMs: number, windowMs: number) {
    const z = this.rates.get(signer) ?? new Map<string, number>();
    for (const [m, t] of z) if (t <= nowMs - windowMs) z.delete(m);
    this.rates.set(signer, z); return z;
  }
  async rateCount(signer: string, nowMs: number, windowMs: number) { return this.window(signer, nowMs, windowMs).size; }
  async reserve(a: ReserveArgs): Promise<ReserveResult> {
    const z = this.window(a.signer, a.nowMs, a.windowMs);
    if (z.size >= a.limit) return "rate_limited";
    const spent = this.spend.get(a.day) ?? 0n;
    if (spent + a.costGwei > a.budgetGwei) return "budget_exhausted";
    this.spend.set(a.day, spent + a.costGwei); z.set(a.member, a.nowMs);
    return "ok";
  }
  async unreserve(signer: string, member: string, day: string, costGwei: bigint) {
    this.rates.get(signer)?.delete(member);
    this.spend.set(day, (this.spend.get(day) ?? 0n) - costGwei);
  }
  async getSpendGwei(day: string) { return this.spend.get(day) ?? 0n; }
  async recent(limit: number) {
    return [...this.intents.values()].map((e) => ({ ...e.rec })).filter((r) => r.status !== "processing")
      .sort((x, y) => (y.createdAt ?? "").localeCompare(x.createdAt ?? "")).slice(0, limit);
  }
  async withLock<T>(name: string, fn: () => Promise<T>) {
    const prev = this.locks.get(name) ?? Promise.resolve();
    const p = prev.then(fn, fn);
    this.locks.set(name, p.catch(() => undefined));
    return p;
  }
  async ping() { return true; }
}

// ---------------------------------------------------------------- redis (Upstash REST)
const LUA_CLAIM = `
if redis.call('EXISTS', KEYS[1]) == 1 then return redis.call('HGETALL', KEYS[1]) end
redis.call('HSET', KEYS[1], unpack(ARGV, 2))
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
return false`;
const LUA_UPDATE = `
if redis.call('EXISTS', KEYS[1]) == 0 then return 0 end
redis.call('HSET', KEYS[1], unpack(ARGV, 2))
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
return 1`;
const LUA_FINALIZE = `
if redis.call('HGET', KEYS[1], 'status') ~= 'submitted' then return 0 end
redis.call('HSET', KEYS[1], unpack(ARGV, 2))
local day = redis.call('HGET', KEYS[1], 'day')
if day then redis.call('INCRBY', KEYS[2] .. day, ARGV[1]) end
return 1`;
const LUA_RESERVE = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', tonumber(ARGV[1]) - tonumber(ARGV[2]))
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then return 'rate_limited' end
local spent = tonumber(redis.call('GET', KEYS[2]) or '0')
if spent + tonumber(ARGV[5]) > tonumber(ARGV[6]) then return 'budget_exhausted' end
redis.call('INCRBY', KEYS[2], ARGV[5])
redis.call('EXPIRE', KEYS[2], 172800)
redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 'ok'`;
const LUA_UNRESERVE = `
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('DECRBY', KEYS[2], ARGV[2])
return 1`;
const LUA_UNLOCK = `
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`;

type Cmd = (string | number)[];
export class RedisStore implements RelayStore {
  readonly kind = "redis" as const;
  constructor(private url: string, private token: string, private ns: string) {}

  private async exec(cmd: Cmd): Promise<any> {
    const res = await fetch(this.url, { method: "POST", headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" }, body: JSON.stringify(cmd.map(String)), cache: "no-store" });
    const j = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    if (!res.ok || j.error) throw new Error(`store error: ${j.error ?? res.status}`); // fail closed
    return j.result;
  }
  private eval(script: string, keys: string[], args: Cmd) { return this.exec(["EVAL", script, keys.length, ...keys, ...args]); }
  private k(...p: string[]) { return `${this.ns}:${p.join(":")}`; }
  private static rec(flat: string[] | null): TxRecord | null {
    if (!flat || !flat.length) return null;
    const o: any = {}; for (let i = 0; i < flat.length; i += 2) o[flat[i]] = flat[i + 1]; return o;
  }

  async claimIntent(hash: string, fields: Partial<TxRecord>, ttlSec: number) {
    const now = new Date().toISOString();
    const r = await this.eval(LUA_CLAIM, [this.k("intent", hash)], [ttlSec, ...toFlat({ ...fields, intentHash: hash, status: "processing", createdAt: now, updatedAt: now })]);
    return RedisStore.rec(r);
  }
  async getIntent(hash: string) { return RedisStore.rec(await this.exec(["HGETALL", this.k("intent", hash)])); }
  async updateIntent(hash: string, fields: Partial<TxRecord>, ttlSec: number) {
    await this.eval(LUA_UPDATE, [this.k("intent", hash)], [ttlSec, ...toFlat(stamp(fields))]);
    if (fields.txHash) {
      await this.exec(["SET", this.k("tx", fields.txHash.toLowerCase()), hash, "EX", INTENT_TTL]);
      await this.exec(["ZADD", this.k("log"), Date.now(), hash]);
    }
  }
  async releaseIntent(hash: string) { await this.exec(["DEL", this.k("intent", hash)]); }
  async finalizeIntent(hash: string, fields: Partial<TxRecord>, deltaGwei: bigint) {
    return (await this.eval(LUA_FINALIZE, [this.k("intent", hash), this.k("spend", "")], [deltaGwei.toString(), ...toFlat(stamp(fields))])) === 1;
  }
  async intentByTx(tx: string) { return (await this.exec(["GET", this.k("tx", tx.toLowerCase())])) ?? null; }
  async rateCount(signer: string, nowMs: number, windowMs: number) {
    return Number(await this.exec(["ZCOUNT", this.k("rate", signer), `(${nowMs - windowMs}`, "+inf"]));
  }
  async reserve(a: ReserveArgs) {
    return (await this.eval(LUA_RESERVE, [this.k("rate", a.signer), this.k("spend", a.day)],
      [a.nowMs, a.windowMs, a.limit, a.member, a.costGwei.toString(), a.budgetGwei.toString()])) as ReserveResult;
  }
  async unreserve(signer: string, member: string, day: string, costGwei: bigint) {
    await this.eval(LUA_UNRESERVE, [this.k("rate", signer), this.k("spend", day)], [member, costGwei.toString()]);
  }
  async getSpendGwei(day: string) { return BigInt((await this.exec(["GET", this.k("spend", day)])) ?? "0"); }
  async recent(limit: number) {
    const hashes: string[] = await this.exec(["ZREVRANGE", this.k("log"), 0, limit - 1]);
    const out: TxRecord[] = [];
    for (const h of hashes) { const r = await this.getIntent(h); if (r) out.push(r); }
    return out;
  }
  async withLock<T>(name: string, fn: () => Promise<T>) {
    const key = this.k("lock", name), token = crypto.randomUUID(), until = Date.now() + 45_000;
    while ((await this.exec(["SET", key, token, "NX", "PX", 30_000])) !== "OK") {
      if (Date.now() > until) throw new Error("store lock timeout");
      await new Promise((r) => setTimeout(r, 100 + Math.random() * 100));
    }
    try { return await fn(); } finally { await this.eval(LUA_UNLOCK, [key], [token]).catch(() => undefined); }
  }
  async ping() { return (await this.exec(["PING"])) === "PONG"; }
}
