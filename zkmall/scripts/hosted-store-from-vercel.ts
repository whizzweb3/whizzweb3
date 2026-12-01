/**
 * Run check-hosted-store.ts against the Upstash instance connected to Vercel project zkmall-relay.
 * Credentials are fetched from the Vercel API (token injected by the sandbox proxy) and passed to the
 * child process via its environment only. Prints variable NAMES and the database host, never values.
 * Usage: NODE_USE_ENV_PROXY=1 npx tsx scripts/hosted-store-from-vercel.ts [--names]
 */
import { spawnSync } from "node:child_process";

const TEAM = "team_AN41MLgRtUrEgoYNUNtnRpqS";
const PROJECT = "prj_A5uiyJzVia6uta3PreSiTCg7wVQP";
const H = { Authorization: "Bearer proxy-injected" };
const api = async (p: string) => {
  const r = await fetch(`https://api.vercel.com${p}${p.includes("?") ? "&" : "?"}teamId=${TEAM}`, { headers: H });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Vercel API ${r.status} ${j?.error?.code ?? ""}`);
  return j;
};

async function main() {
  const { envs } = await api(`/v10/projects/${PROJECT}/env`);
  for (const e of envs) console.log(`  ${String(e.key).padEnd(34)} ${String(e.type).padEnd(10)} ${(e.target ?? []).join("+")}`);
  if (process.argv.includes("--names")) return;
  const pick = async (...names: string[]) => {
    for (const n of names) {
      const e = envs.find((x: any) => x.key === n && x.target?.includes("production"));
      if (e) return (await api(`/v1/projects/${PROJECT}/env/${e.id}`)).value as string;
    }
    return undefined;
  };
  const url = await pick("UPSTASH_REDIS_REST_URL", "KV_REST_API_URL");
  const token = await pick("UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_TOKEN");
  if (!url || !token) throw new Error("Upstash REST URL/token not found on zkmall-relay (Production)");
  if (token.length < 20 || !/^[A-Za-z0-9=_-]+$/.test(token)) throw new Error("token value has unexpected shape (sensitive var unreadable?)");
  console.log(`\nhosted Redis host: ${new URL(url).host}`);
  const r = spawnSync("npx", ["tsx", "scripts/check-hosted-store.ts"], { stdio: "inherit", env: { ...process.env, UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: token, KV_REST_API_URL: "", KV_REST_API_TOKEN: "" } });
  process.exit(r.status ?? 1);
}
main().catch((e) => { console.error("ERROR", e.message); process.exit(1); });
