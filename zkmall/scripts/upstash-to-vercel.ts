/**
 * Copy the Upstash Redis REST URL + token into Vercel project zkmall-relay (encrypted env vars),
 * container-to-API only. Both credentials are injected by the sandbox proxy; values are never printed.
 * Usage: NODE_USE_ENV_PROXY=1 npx tsx scripts/upstash-to-vercel.ts [databaseName]
 */
const TEAM = "team_AN41MLgRtUrEgoYNUNtnRpqS";
const PROJECT = "prj_A5uiyJzVia6uta3PreSiTCg7wVQP";

async function main() {
  const r = await fetch("https://api.upstash.com/v2/redis/databases", { headers: { Authorization: "Basic cHJveHk6aW5qZWN0ZWQ=" } });
  if (!r.ok) throw new Error(`Upstash API ${r.status}`);
  const dbs: any[] = await r.json();
  console.log(`Upstash databases: ${dbs.map((d) => `${d.database_name} (${d.endpoint}, ${d.state})`).join("; ") || "none"}`);
  const want = process.argv[2];
  const active = dbs.filter((d) => d.state === "active" && (!want || d.database_name === want));
  if (active.length !== 1) throw new Error(`expected exactly one active database${want ? ` named ${want}` : ""}, found ${active.length}`);
  const db = active[0];
  let token: string = db.rest_token;
  if (!token) { // list endpoint may omit secrets; fetch details
    const d = await (await fetch(`https://api.upstash.com/v2/redis/database/${db.database_id}`, { headers: { Authorization: "Basic cHJveHk6aW5qZWN0ZWQ=" } })).json();
    token = d.rest_token;
  }
  if (!token) throw new Error("no REST token returned (key may lack permission)");
  const url = `https://${db.endpoint}`;
  const v = await fetch(`https://api.vercel.com/v10/projects/${PROJECT}/env?upsert=true&teamId=${TEAM}`, {
    method: "POST", headers: { Authorization: "Bearer proxy-injected", "Content-Type": "application/json" },
    body: JSON.stringify([
      { key: "UPSTASH_REDIS_REST_URL", value: url, type: "encrypted", target: ["production", "development"] },
      { key: "UPSTASH_REDIS_REST_TOKEN", value: token, type: "encrypted", target: ["production", "development"] },
    ]),
  });
  const vj: any = await v.json().catch(() => ({}));
  if (!v.ok || vj.failed?.length) throw new Error(`Vercel API ${v.status} ${JSON.stringify(vj.failed ?? vj.error ?? "").slice(0, 200)}`);
  console.log(`configured UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN on zkmall-relay (host ${db.endpoint})`);
  token = "";
}
main().catch((e) => { console.error("ERROR", e.message); process.exit(1); });
