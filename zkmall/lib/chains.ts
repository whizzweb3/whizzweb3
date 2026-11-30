import { defineChain } from "viem";

/**
 * Elysium networks, as published in the ethereum-lists/chains registry (eip155-1339 / eip155-1338).
 * RPC reachability and contract compatibility were NOT verified from the build sandbox (network blocked).
 */
export const elysiumMainnet = defineChain({
  id: 1339, name: "Elysium", nativeCurrency: { name: "PYR", symbol: "PYR", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.elysiumchain.tech", "https://rpc.elysiumchain.us"] } },
  blockExplorers: { default: { name: "Elysium explorer", url: "https://explorer.elysiumchain.tech" } },
});
export const elysiumTestnet = defineChain({
  id: 1338, name: "Elysium Testnet (Atlantis)", nativeCurrency: { name: "PYR", symbol: "PYR", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.atlantischain.network"] } },
  blockExplorers: { default: { name: "Atlantis explorer", url: "https://blockscout.atlantischain.network" } },
  testnet: true,
});

/** The chain this deployment targets, configured by NEXT_PUBLIC_* env vars. */
export const appChain = defineChain({
  id: Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 31337),
  name: process.env.NEXT_PUBLIC_CHAIN_NAME ?? "Local Anvil (test)",
  nativeCurrency: Number(process.env.NEXT_PUBLIC_CHAIN_ID) === 1339 || Number(process.env.NEXT_PUBLIC_CHAIN_ID) === 1338
    ? { name: "PYR", symbol: "PYR", decimals: 18 } : { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [process.env.NEXT_PUBLIC_RPC_URL ?? "http://127.0.0.1:8545"] } },
  testnet: Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 31337) !== 1339,
});
export const explorerUrl = process.env.NEXT_PUBLIC_EXPLORER_URL || "";
export const isLocalChain = appChain.id === 31337;
