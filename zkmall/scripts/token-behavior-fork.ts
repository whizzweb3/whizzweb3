/**
 * LOCAL MAINNET-FORK token behavior check (sends nothing to mainnet).
 * Requires: anvil --fork-url https://rpc.elysium.kinetiq.xyz --chain-id 99901 --port 8546
 * Deploys ZKmallSettlement on the fork, enables the canonical tokens and settles a signed intent
 * for each, checking exact balance deltas (no fee-on-transfer), bool returns, no rebasing, gas.
 * Usage: npx tsx scripts/token-behavior-fork.ts [forkRpc]
 */
import { readFileSync } from "node:fs";
import { createPublicClient, createTestClient, createWalletClient, defineChain, encodeFunctionData, http, parseAbi, parseEther, parseUnits, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { intentDomain, intentTypes, settlementAbi } from "../lib/intent";

const RPC = process.argv[2] ?? "http://127.0.0.1:8546";
const chain = defineChain({ id: 99901, name: "Elysium fork", nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http() });
const test = createTestClient({ chain, mode: "anvil", transport: http() });
const OWNER = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const A = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const B = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" as Address;
const RELAYER = privateKeyToAccount("0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6");
const WHYPE = "0xbA876237B0F021A6c6D852d6c26E107997cC5E81" as Address; // official docs, Elysium mainnet
const USDC = "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65" as Address;  // official docs, Elysium mainnet
const ERC20_GATEWAY = "0x5DC84e4Cb0F9082246E92a5585C5395592B1aF1f" as Address;
const erc20 = parseAbi([
  "function balanceOf(address) view returns (uint256)", "function approve(address,uint256) returns (bool)",
  "function transfer(address,uint256) returns (bool)", "function decimals() view returns (uint8)",
  "function deposit() payable", "function withdraw(uint256)", "function bridgeMint(address,uint256)",
]);
const w = (acct: any) => createWalletClient({ chain, transport: http(), account: acct });
const wait = (hash: Hex) => pub.waitForTransactionReceipt({ hash });
const bal = (t: Address, a: Address) => pub.readContract({ address: t, abi: erc20, functionName: "balanceOf", args: [a] });
const results: [string, boolean, string][] = [];
const check = (n: string, ok: boolean, d = "") => results.push([n, ok, d]);

async function main() {
  if ((await pub.getChainId()) !== 99901) throw new Error("not a 99901 fork");
  const art = JSON.parse(readFileSync("contracts/out/ZKmallSettlement.sol/ZKmallSettlement.json", "utf8"));
  const dep = await wait(await w(OWNER).deployContract({ abi: art.abi, bytecode: art.bytecode.object, args: [OWNER.address] }));
  const S = dep.contractAddress!;
  for (const t of [WHYPE, USDC]) await wait(await w(OWNER).writeContract({ address: S, abi: art.abi, functionName: "setTokenSupport", args: [t, true] } as any));

  // Fund A: WHYPE by wrapping native HYPE; USDC by impersonating the official ERC-20 gateway (bridge mint).
  const hypeBefore = await pub.getBalance({ address: A.address });
  const wr = await wait(await w(A).writeContract({ address: WHYPE, abi: erc20, functionName: "deposit", value: parseEther("2") }));
  check("WHYPE deposit wraps 1:1", (await bal(WHYPE, A.address)) >= parseEther("2") && hypeBefore - (await pub.getBalance({ address: A.address })) === parseEther("2") + wr.gasUsed * wr.effectiveGasPrice);
  await test.impersonateAccount({ address: ERC20_GATEWAY });
  await test.setBalance({ address: ERC20_GATEWAY, value: parseEther("1") });
  await wait(await createWalletClient({ chain, transport: http(), account: ERC20_GATEWAY }).sendTransaction({ to: USDC, data: encodeFunctionData({ abi: erc20, functionName: "bridgeMint", args: [A.address, parseUnits("100", 6)] }) } as any));
  await test.stopImpersonatingAccount({ address: ERC20_GATEWAY });
  check("USDC minted via official gateway (fork only)", (await bal(USDC, A.address)) >= parseUnits("100", 6));

  for (const [label, token, amount] of [["WHYPE", WHYPE, parseEther("0.5")], ["USDC", USDC, parseUnits("12.345678", 6)]] as const) {
    const dec = await pub.readContract({ address: token, abi: erc20, functionName: "decimals" });
    check(`${label} decimals`, dec === (label === "USDC" ? 6 : 18), String(dec));
    const sim = await pub.simulateContract({ account: A, address: token, abi: erc20, functionName: "approve", args: [S, amount] });
    check(`${label} approve returns true`, sim.result === true);
    await wait(await w(A).writeContract(sim.request));
    const tsim = await pub.simulateContract({ account: A, address: token, abi: erc20, functionName: "transfer", args: [B, 1n] });
    check(`${label} transfer returns true`, tsim.result === true);

    const [a0, b0] = [await bal(token, A.address), await bal(token, B)];
    const nonce = await pub.readContract({ address: S, abi: settlementAbi, functionName: "nonces", args: [A.address] });
    const intent = { signer: A.address, token, recipient: B, amount, nonce, deadline: (await pub.getBlock()).timestamp + 3600n };
    const signature = await A.signTypedData({ domain: intentDomain(99901, S), types: intentTypes, primaryType: "TransferIntent", message: intent });
    const rc = await wait(await w(RELAYER).writeContract({ address: S, abi: settlementAbi, functionName: "settle", args: [intent, signature] } as any));
    const [a1, b1] = [await bal(token, A.address), await bal(token, B)];
    check(`${label} settle succeeds via relayer`, rc.status === "success" && rc.from.toLowerCase() === RELAYER.address.toLowerCase(), `gasUsed=${rc.gasUsed}`);
    check(`${label} exact deltas (no fee-on-transfer)`, a0 - a1 === amount && b1 - b0 === amount, `A-${a0 - a1} B+${b1 - b0}`);
    await test.mine({ blocks: 50 });
    await test.increaseTime({ seconds: 86400 }); await test.mine({ blocks: 1 });
    check(`${label} balances stable over time (no rebasing)`, (await bal(token, A.address)) === a1 && (await bal(token, B)) === b1);
    const replay = await pub.simulateContract({ account: RELAYER, address: S, abi: settlementAbi, functionName: "settle", args: [intent, signature] }).then(() => "no revert", (e) => e.shortMessage ?? "revert");
    check(`${label} replay reverts`, replay !== "no revert", replay.slice(0, 80));
  }

  const ww = await wait(await w(A).writeContract({ address: WHYPE, abi: erc20, functionName: "withdraw", args: [parseEther("0.1")] }));
  check("WHYPE withdraw unwraps (succeeds)", ww.status === "success");

  console.log(`== Token behavior on local Elysium mainnet fork (block ${await pub.getBlockNumber()}) ==`);
  for (const [n, ok, d] of results) console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d ? `  — ${d}` : ""}`);
  const failed = results.filter((x) => !x[1]).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
