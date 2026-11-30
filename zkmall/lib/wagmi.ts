import { createConfig, http } from "wagmi";
import { injected, mock } from "@wagmi/core";
import { appChain, isLocalChain } from "./chains";

// Anvil's well-known dev accounts #1 and #2. Signing is performed by the local Anvil node,
// which holds these public test keys. Enabled only for local chain 31337 and when explicitly flagged.
const ANVIL_TEST_ACCOUNTS = (process.env.NEXT_PUBLIC_ANVIL_TEST_ACCOUNTS ?? "").split(",").filter(Boolean) as `0x${string}`[];
export const testWalletsEnabled = isLocalChain && process.env.NEXT_PUBLIC_ENABLE_ANVIL_TEST_WALLETS === "true";

export const wagmiConfig = createConfig({
  chains: [appChain],
  ssr: true,
  connectors: [
    injected(),
    ...(testWalletsEnabled
      ? ANVIL_TEST_ACCOUNTS.map((a, i) => {
          const c = mock({ accounts: [a] as [`0x${string}`], features: { reconnect: true } });
          return (cfg: any) => ({ ...c(cfg), id: `anvil-${i}`, name: `Anvil test wallet ${i === 0 ? "A" : "B"}` });
        })
      : []),
  ],
  transports: { [appChain.id]: http() },
});
