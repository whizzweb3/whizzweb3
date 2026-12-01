/** Compare on-chain runtime code with the local Foundry artifact, masking immutables. */
import { readFileSync } from "node:fs";
const [rpc, ...pairs] = process.argv.slice(2); // rpc name=address ...
async function code(addr: string) {
  const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getCode", params: [addr, "latest"] }) });
  return ((await r.json()).result as string).slice(2);
}
async function main() {
let ok = true;
for (const p of pairs) {
  const [name, addr] = p.split("=");
  const art = JSON.parse(readFileSync(`contracts/out/${name}.sol/${name}.json`, "utf8"));
  let local: string = art.deployedBytecode.object.slice(2);
  let chain = await code(addr);
  for (const refs of Object.values(art.deployedBytecode.immutableReferences ?? {}) as { start: number; length: number }[][])
    for (const { start, length } of refs) {
      const z = "0".repeat(length * 2);
      local = local.slice(0, start * 2) + z + local.slice((start + length) * 2);
      chain = chain.slice(0, start * 2) + z + chain.slice((start + length) * 2);
    }
  const match = local === chain && chain.length > 0;
  ok &&= match;
  console.log(`${name} @ ${addr}: on-chain ${chain.length / 2} bytes, artifact ${local.length / 2} bytes, match (immutables masked) = ${match}`);
}
process.exit(ok ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
