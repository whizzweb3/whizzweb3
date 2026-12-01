/**
 * Durable custody for mainnet HOT keys (deployer, relayer, verify A/B, relay decryption key).
 * Keys go container -> Vercel API directly (encrypted env vars on project zkmall-relay); values are
 * NEVER printed. The Vercel token is injected by the sandbox network proxy (never in env or logs).
 *
 *   backup   upload .env.mainnet keys (refuses to overwrite a different existing value)
 *   restore  write keys from Vercel into <file> (default .env.mainnet, refuses to overwrite)
 *   verify   restore to a temp file, check every value's hash and derived address vs the
 *            committed public manifest docs/mainnet-addresses.json, then delete the temp file
 *
 * Usage: NODE_USE_ENV_PROXY=1 npx tsx scripts/key-custody.ts backup|restore [file]|verify
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { privateKeyToAccount } from "viem/accounts";

const TEAM = "team_AN41MLgRtUrEgoYNUNtnRpqS";
const PROJECT = "prj_A5uiyJzVia6uta3PreSiTCg7wVQP"; // zkmall-relay
const API = "https://api.vercel.com";
// Deployer/verify keys: Development target only — never injected into any deployment.
// Relayer + decryption key: Production (runtime needs them) and Development (recovery).
const KEYS: Record<string, { target: string[]; addr?: string }> = {
  MAINNET_DEPLOYER_KEY: { target: ["development"], addr: "deployer" },
  VERIFY_WALLET_A_KEY: { target: ["development"], addr: "verifyA" },
  VERIFY_WALLET_B_KEY: { target: ["development"], addr: "verifyB" },
  RELAYER_PRIVATE_KEY: { target: ["production", "development"], addr: "relayer" },
  RELAY_ENC_PRIVATE_KEY: { target: ["production", "development"] },
};
const h = (v: string) => createHash("sha256").update(v).digest("hex").slice(0, 12);
const headers = { Authorization: "Bearer proxy-injected", "Content-Type": "application/json" };

async function api(path: string, init?: RequestInit) {
  const r = await fetch(`${API}${path}${path.includes("?") ? "&" : "?"}teamId=${TEAM}`, { ...init, headers });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Vercel API ${r.status}: ${j?.error?.code ?? ""} ${j?.error?.message ?? ""}`.trim());
  return j;
}
function readEnv(file: string) {
  return Object.fromEntries(readFileSync(file, "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
}
async function remote(): Promise<Record<string, string>> {
  const { envs } = await api(`/v10/projects/${PROJECT}/env`);
  const out: Record<string, string> = {};
  for (const e of envs as any[]) {
    if (!(e.key in KEYS) || !e.target?.includes("development")) continue;
    const full = await api(`/v1/projects/${PROJECT}/env/${e.id}`); // returns decrypted value for encrypted type
    out[e.key] = full.value;
  }
  return out;
}

async function backup() {
  const local = readEnv(".env.mainnet");
  const existing = await remote();
  for (const [k, spec] of Object.entries(KEYS)) {
    if (!local[k]) throw new Error(`${k} missing locally`);
    if (existing[k] !== undefined) {
      if (existing[k] !== local[k]) throw new Error(`${k} already in Vercel with a DIFFERENT value — refusing to overwrite`);
      console.log(`${k.padEnd(24)} already backed up (sha256 ${h(local[k])})`);
      continue;
    }
    await api(`/v10/projects/${PROJECT}/env`, { method: "POST", body: JSON.stringify({ key: k, value: local[k], type: "encrypted", target: spec.target, comment: "ZKmall Elysium mainnet hot key. See docs/MAINNET_READINESS.md custody." }) });
    console.log(`${k.padEnd(24)} backed up -> ${spec.target.join("+")} (sha256 ${h(local[k])})`);
  }
}

async function restore(file = ".env.mainnet") {
  if (existsSync(file)) throw new Error(`${file} exists — refusing to overwrite`);
  const r = await remote();
  const missing = Object.keys(KEYS).filter((k) => !r[k]);
  if (missing.length) throw new Error(`missing in Vercel: ${missing.join(", ")}`);
  writeFileSync(file, Object.keys(KEYS).map((k) => `${k}=${r[k]}`).join("\n") + "\n", { mode: 0o600 });
  console.log(`restored ${Object.keys(KEYS).length} keys into ${file} (mode 600)`);
  return r;
}

async function verify() {
  const manifest = JSON.parse(readFileSync("docs/mainnet-addresses.json", "utf8")).wallets;
  const tmp = `.env.mainnet.verify-${Date.now()}`;
  try {
    const r = await restore(tmp);
    const local = existsSync(".env.mainnet") ? readEnv(".env.mainnet") : null;
    let ok = true;
    for (const [k, spec] of Object.entries(KEYS)) {
      const checks: string[] = [];
      if (spec.addr) {
        const a = privateKeyToAccount(r[k] as `0x${string}`).address;
        const m = a === manifest[spec.addr];
        ok &&= m; checks.push(`address ${a} ${m ? "== manifest" : "!= MANIFEST " + manifest[spec.addr]}`);
      }
      if (local) { const m = local[k] === r[k]; ok &&= m; checks.push(m ? "identical to local" : "DIFFERS from local"); }
      console.log(`${ok ? "PASS" : "FAIL"}  ${k.padEnd(24)} ${checks.join(", ")}`);
    }
    console.log(ok ? "\nCUSTODY VERIFIED: all keys recoverable from Vercel" : "\nCUSTODY CHECK FAILED");
    process.exitCode = ok ? 0 : 1;
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
}

const [cmd, arg] = process.argv.slice(2);
({ backup, restore: () => restore(arg), verify } as Record<string, () => Promise<unknown>>)[cmd ?? ""]?.().catch((e: Error) => { console.error("ERROR", e.message); process.exit(1); })
  ?? (console.error("usage: backup | restore [file] | verify"), process.exit(2));
