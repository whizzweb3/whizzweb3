/**
 * READ-ONLY Elysium mainnet compatibility check and deployment cost estimate.
 * Sends no transactions and needs no key: eth_call / eth_estimateGas only (with state overrides).
 * Usage: npx tsx scripts/mainnet-estimate.ts [rpcUrl]
 */
import { readFileSync } from "node:fs";
import { createPublicClient, encodeDeployData, encodeFunctionData, formatEther, http, type Address, type Hex } from "viem";

const RPC = process.argv[2] ?? "https://rpc.elysium.kinetiq.xyz";
const EXPECTED_CHAIN = 99901;
const art = (n: string) => JSON.parse(readFileSync(`contracts/out/${n}.sol/${n}.json`, "utf8"));
const settlement = art("ZKmallSettlement");
const OWNER = "0x000000000000000000000000000000000000dEaD" as Address; // placeholder for estimation only
const FAKE = "0x00000000000000000000000000000000000Ab1e5" as Address;

async function rpc(method: string, params: unknown[]) {
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}

async function main() {
  const pub = createPublicClient({ transport: http(RPC) });
  const chainId = await pub.getChainId();
  if (chainId !== EXPECTED_CHAIN) throw new Error(`Expected Elysium mainnet ${EXPECTED_CHAIN}, got ${chainId}`);
  const [block, gasPrice, client] = await Promise.all([pub.getBlock(), pub.getGasPrice(), rpc("web3_clientVersion", []).catch(() => "?")]);
  const out: Record<string, string> = {
    "chain id": `${chainId}`, client: String(client), "latest block": `${block.number}`,
    "base fee (gwei)": `${Number(block.baseFeePerGas ?? 0n) / 1e9}`, "eth_gasPrice (gwei)": `${Number(gasPrice) / 1e9}`,
  };

  // Opcode support: PUSH0 (Shanghai) and MCOPY (Cancun) via init code that returns 1 on success.
  const probe = async (code: Hex) => rpc("eth_call", [{ data: code }, "latest"]).then((r: string) => (BigInt(r || "0x0") === 1n ? "supported" : `unexpected ${r}`), (e) => `unsupported (${e.message.slice(0, 60)})`);
  out["PUSH0"] = await probe("0x5f600101600052602060" + "00f3" as Hex);          // PUSH0 PUSH1 1 ADD -> 1
  // MSTORE(0,1); MCOPY(dst=0x20, src=0, len=0x20); MSTORE(0, MLOAD(0x20)); RETURN(0,0x20)
  out["MCOPY"] = await probe("0x6001600052602060006020" + "5e60205160005260206000f3" as Hex);
  // ecrecover precompile
  const ec = await rpc("eth_call", [{ to: "0x0000000000000000000000000000000000000001", data: "0x" + "00".repeat(128) }, "latest"]).catch((e) => `err ${e.message}`);
  out["ecrecover precompile"] = typeof ec === "string" && ec.startsWith("0x") ? "callable" : String(ec);

  // Deployment gas (includes Nitro's L1 data component in eth_estimateGas).
  const deployData = encodeDeployData({ abi: settlement.abi, bytecode: settlement.bytecode.object, args: [OWNER] });
  const deployGas = BigInt(await rpc("eth_estimateGas", [{ from: OWNER, data: deployData }, "latest"]));
  // Runtime-code dry run of the constructor result + setTokenSupport by the owner, via state override.
  const runtime = (await rpc("eth_call", [{ from: OWNER, data: deployData }, "latest"])) as Hex;
  out["constructor executes; runtime size (bytes)"] = `${(runtime.length - 2) / 2} (deployedBytecode ${(settlement.deployedBytecode.object.length - 2) / 2})`;
  const ownerSlot = "0x0000000000000000000000000000000000000000000000000000000000000004"; // Ownable._owner (forge inspect storageLayout: slot 4)
  const override = { [FAKE]: { code: runtime, stateDiff: { [ownerSlot]: "0x" + OWNER.slice(2).toLowerCase().padStart(64, "0") } } };
  const tokenGas = BigInt(await rpc("eth_estimateGas", [{ from: OWNER, to: FAKE, data: encodeFunctionData({ abi: settlement.abi, functionName: "setTokenSupport", args: ["0x00000000000000000000000000000000000000AA", true] }) }, "latest", override]));
  const ds = await rpc("eth_call", [{ to: FAKE, data: encodeFunctionData({ abi: settlement.abi, functionName: "domainSeparator" }) }, "latest", override]);
  out["domainSeparator() on mainnet state"] = ds;

  const price = gasPrice;
  const fmt = (g: bigint, mult = 1n) => `${g} gas ≈ ${formatEther(g * price * mult)} HYPE`;
  out["deploy ZKmallSettlement"] = fmt(deployGas);
  out["setTokenSupport (per token)"] = fmt(tokenGas);
  out["total (deploy + 1 token)"] = fmt(deployGas + tokenGas);
  out["total at 3x gas price (budget)"] = fmt(deployGas + tokenGas, 3n);
  out["settle() per transfer (local measured 66,7xx gas)"] = `≈ ${formatEther(67_000n * price)} HYPE at current price`;
  console.log(`== Elysium mainnet read-only check (${new Date().toISOString()}) ==`);
  for (const [k, v] of Object.entries(out)) console.log(`${k.padEnd(48)} ${v}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
