import { defineChain } from "viem";

/**
 * Kinetiq's Elysium (HYPE gas, settles to Hyperliquid's HyperEVM). Values from Kinetiq docs,
 * Chainlist and Quicknode/Dwellir provider docs, checked 2026-11-30. NOT the unrelated
 * Vulcan Forged "Elysium" (chain 1338/1339) bundled in some chain registries and in viem.
 * RPCs were not reachable from the build sandbox; explorer URLs are unconfirmed.
 */
export const elysiumMainnet = defineChain({
  id: 99901, name: "Elysium", nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.elysium.kinetiq.xyz"] } },
  blockExplorers: { default: { name: "Elysium explorer (unconfirmed path)", url: "https://elysium.kinetiq.xyz/explorer" } },
});
export const elysiumTestnet = defineChain({
  id: 99801, name: "Elysium Testnet", nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: ["https://testnet-rpc.elysium.kinetiq.xyz"] } },
  blockExplorers: { default: { name: "Elysium testnet explorer (unconfirmed)", url: "https://testnet.elysium.kinetiq.xyz" } },
  testnet: true,
});
const ELYSIUM_IDS = [99901, 99801];

/** The chain this deployment targets, configured by NEXT_PUBLIC_* env vars. */
export const appChain = defineChain({
  id: Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 31337),
  name: process.env.NEXT_PUBLIC_CHAIN_NAME ?? "Local Anvil (test)",
  nativeCurrency: ELYSIUM_IDS.includes(Number(process.env.NEXT_PUBLIC_CHAIN_ID))
    ? { name: "HYPE", symbol: "HYPE", decimals: 18 } : { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [process.env.NEXT_PUBLIC_RPC_URL ?? ""] } },
  testnet: Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 31337) !== 99901,
});
export const explorerUrl = process.env.NEXT_PUBLIC_EXPLORER_URL || "";
export const isLocalChain = appChain.id === 31337;
