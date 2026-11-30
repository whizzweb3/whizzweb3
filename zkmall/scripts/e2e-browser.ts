/**
 * LOCAL ANVIL browser E2E. Drives the real UI with Playwright using the "Anvil test wallet A"
 * connector (signatures and the approval tx are produced by the local Anvil node for its dev account).
 * Verifies on-chain results independently. Usage: npx tsx scripts/e2e-browser.ts [baseUrl]
 */
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright") as { chromium: any };
import { createPublicClient, http, formatUnits, parseUnits, type Address } from "viem";
import { foundry } from "viem/chains";

const BASE = process.argv[2] ?? "http://localhost:3000";
const A = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as Address;
const B = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" as Address;
const pub = createPublicClient({ chain: foundry, transport: http() });
const bal = [{ type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] }, { type: "function", name: "allowance", stateMutability: "view", inputs: [{ name: "o", type: "address" }, { name: "s", type: "address" }], outputs: [{ type: "uint256" }] }] as const;

async function main() {
  const cfg = await (await fetch(`${BASE}/api/relay/config`)).json();
  const token = cfg.tokens[0].address as Address;
  const tokBal = (a: Address) => pub.readContract({ address: token, abi: bal, functionName: "balanceOf", args: [a] });
  const allowance = await pub.readContract({ address: token, abi: bal, functionName: "allowance", args: [A, cfg.settlement] });
  const amount = allowance / 10n ** 18n + 7n; // exceeds allowance -> UI must ask for approval first
  const browser = await chromium.launch();
  const errors: string[] = [];

  // Screenshots: desktop + mobile, all pages.
  for (const [name, vp] of [["desktop", { width: 1440, height: 900 }], ["mobile", { width: 390, height: 844 }]] as const) {
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    p.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
    await p.goto(`${BASE}/`, { waitUntil: "networkidle" });
    await p.waitForTimeout(2500);
    await p.screenshot({ path: `docs/screenshots/home-${name}.png` });
    await p.screenshot({ path: `docs/screenshots/home-full-${name}.png`, fullPage: true });
    const hasCanvas = await p.locator(".sculpture-canvas canvas").count();
    console.log(`${name}: hero WebGL canvas rendered = ${hasCanvas > 0}`);
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    console.log(`${name}: horizontal overflow = ${overflow}`);
    await ctx.close();
  }

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${BASE}/app`, { waitUntil: "networkidle" });
  await page.getByTestId("connect-anvil-0").click();
  await page.getByTestId("balance").filter({ hasText: "tZUSD" }).waitFor();
  console.log("UI balance:", await page.getByTestId("balance").innerText());
  await page.getByTestId("recipient").fill(B);
  await page.getByTestId("amount").fill(amount.toString());
  await page.screenshot({ path: "docs/screenshots/app-approval.png" });

  await page.getByTestId("approve").click();
  await page.getByTestId("review").waitFor({ timeout: 30000 });
  await page.waitForFunction(() => !(document.querySelector('[data-testid="review"]') as HTMLButtonElement)?.disabled, null, { timeout: 30000 });
  console.log("approval confirmed via UI (A paid gas for approval)");

  const before = { A: await tokBal(A), B: await tokBal(B), Aeth: await pub.getBalance({ address: A }), Ceth: await pub.getBalance({ address: cfg.relayer }) };
  await page.getByTestId("review").click();
  await page.screenshot({ path: "docs/screenshots/app-review.png" });

  // Capture what actually goes over the wire.
  let wire = "";
  page.on("request", (r) => { if (r.url().endsWith("/api/relay/submit")) wire = r.postData() ?? ""; });
  await page.getByTestId("sign").click();
  await page.getByTestId("confirmed").waitFor({ timeout: 60000 });
  const txHash = (await page.getByTestId("tx-hash").innerText()).trim() as `0x${string}`;
  await page.waitForTimeout(800);
  await page.screenshot({ path: "docs/screenshots/app-confirmed.png" });

  const rcpt = await pub.getTransactionReceipt({ hash: txHash });
  const tx = await pub.getTransaction({ hash: txHash });
  const after = { A: await tokBal(A), B: await tokBal(B), Aeth: await pub.getBalance({ address: A }), Ceth: await pub.getBalance({ address: cfg.relayer }) };

  await page.goto(`${BASE}/activity`, { waitUntil: "networkidle" });
  await page.getByTestId("activity-list").waitFor();
  const activityHas = (await page.getByTestId("activity-list").innerText()).includes(`${txHash.slice(0, 6)}…${txHash.slice(-4)}`);
  await page.screenshot({ path: "docs/screenshots/activity.png", fullPage: true });
  const m = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mp = await m.newPage();
  await mp.goto(`${BASE}/app`, { waitUntil: "networkidle" });
  await mp.screenshot({ path: "docs/screenshots/app-mobile.png", fullPage: true });
  await browser.close();

  const checks = {
    "UI shows real tx hash with success receipt": rcpt.status === "success",
    "settlement sent by relayer": tx.from.toLowerCase() === cfg.relayer.toLowerCase(),
    "B received amount": after.B - before.B === parseUnits(amount.toString(), 18),
    "A token debited": before.A - after.A === parseUnits(amount.toString(), 18),
    "A native balance unchanged by settlement": after.Aeth === before.Aeth,
    "relayer paid gas": before.Ceth - after.Ceth === rcpt.gasUsed * rcpt.effectiveGasPrice,
    "wire payload is ciphertext only": wire.includes('"ct"') && !wire.toLowerCase().includes(B.slice(2).toLowerCase()) && !wire.includes("signature"),
    "activity page lists tx": activityHas,
    "no page errors": errors.length === 0,
  };
  console.log({ txHash, block: rcpt.blockNumber, gasUsed: rcpt.gasUsed, amount: amount.toString(), B_before: formatUnits(before.B, 18), B_after: formatUnits(after.B, 18) });
  console.log("wire sample:", wire.slice(0, 140) + "…");
  if (errors.length) console.log("page errors:", errors);
  console.table(checks);
  process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
