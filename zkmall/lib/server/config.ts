import { getAddress, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env ${name}`);
  return v;
}

export type TokenConfig = { address: Address; symbol: string; decimals: number; maxTransfer: bigint };

export function loadServerConfig() {
  const tokens: TokenConfig[] = JSON.parse(req("SUPPORTED_TOKENS")).map((t: any) => ({
    address: getAddress(t.address), symbol: String(t.symbol), decimals: Number(t.decimals),
    maxTransfer: BigInt(t.maxTransfer),
  }));
  const relayerKey = req("RELAYER_PRIVATE_KEY") as Hex;
  const cfg = {
    chainId: Number(req("CHAIN_ID")),
    chainName: process.env.CHAIN_NAME ?? "Local Anvil",
    isLocal: (process.env.CHAIN_IS_LOCAL ?? "true") === "true",
    rpcUrl: req("RPC_URL"),
    publicRpcUrl: process.env.NEXT_PUBLIC_RPC_URL ?? req("RPC_URL"),
    explorerUrl: process.env.EXPLORER_URL || null,
    settlement: getAddress(req("SETTLEMENT_ADDRESS")),
    deployBlock: BigInt(process.env.SETTLEMENT_DEPLOY_BLOCK ?? "0"),
    relayerAccount: privateKeyToAccount(relayerKey),
    encPrivateKey: req("RELAY_ENC_PRIVATE_KEY"),
    tokens,
    maxDeadlineSeconds: Number(process.env.MAX_DEADLINE_SECONDS ?? "3600"),
    maxGasPerTx: BigInt(process.env.MAX_GAS_PER_TX ?? "150000"),
    maxGasPriceWei: BigInt(process.env.MAX_GAS_PRICE_WEI ?? "50000000000"),
    dailyGasBudgetWei: BigInt(process.env.DAILY_GAS_BUDGET_WEI ?? "50000000000000000"),
    perSignerPerHour: Number(process.env.MAX_INTENTS_PER_SIGNER_PER_HOUR ?? "20"),
    allowedSigners: (process.env.RELAY_ALLOWED_SIGNERS ?? "").split(",").filter(Boolean).map((a) => getAddress(a.trim())),
    store: {
      url: process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL ?? "",
      token: process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN ?? "",
    },
    // Explicit kill switch: submissions are refused on non-local chains unless set to "true".
    submitEnabled: (process.env.RELAY_SUBMIT_ENABLED ?? "") === "true",
  };
  if (!cfg.isLocal) {
    // Fail closed: a real network needs persistent state and a signer allowlist.
    if (!cfg.allowedSigners.length) throw new Error("Non-local chain requires RELAY_ALLOWED_SIGNERS (signer allowlist must stay enabled)");
    // Temporary allowlisted launch without Redis: per-instance limits only; on-chain nonce/signature
    // checks still guarantee replay safety, and relayer spend is capped by its (small) balance.
    const memoryOk = (process.env.RELAY_ALLOW_MEMORY_STORE ?? "") === "true";
    if ((!cfg.store.url || !cfg.store.token) && !memoryOk) throw new Error("Non-local chain requires UPSTASH_REDIS_REST_URL/TOKEN (persistent relay state)");
  }
  return cfg;
}
export type ServerConfig = ReturnType<typeof loadServerConfig>;
