# Codex handoff — ZKmall

## State (2026-11-30)
- Local MVP working end to end on **Anvil (31337) only**. Not deployed to Elysium. Not audited. Not production-ready.
- Tests: 21 Foundry, 26 relay security, HTTP E2E, Playwright browser E2E. All passing. Evidence: `docs/VERIFICATION.md`.
- Public static design preview (no relay, RPC or wallet): built by `scripts/build-preview.sh` → `out/`.

## Target network: Kinetiq's Elysium (HYPE)
Not Vulcan Forged's "Elysium" (1338/1339, PYR/LAVA). That one is in ethereum-lists and in viem's bundled `elysiumTestnet`, so don't import Elysium from `viem/chains`.

| | Mainnet | Testnet |
|---|---|---|
| Chain ID | 99901 | 99801 |
| RPC | https://rpc.elysium.kinetiq.xyz | https://testnet-rpc.elysium.kinetiq.xyz |
| Gas token | HYPE | HYPE (faucet: elysium.kinetiq.xyz) |
| Explorer | unconfirmed | unconfirmed |
| Settles to | HyperEVM (999) | HyperEVM testnet (998) |

### Live verification (2026-11-30, from cloud env "whizzweb3" with the Kinetiq hosts allowlisted)
| Call | Testnet | Mainnet |
|---|---|---|
| eth_chainId | `0x185d9` (99801) | `0x1863d` (99901) |
| eth_blockNumber | `0x1f5cca2` (32,886,946) | `0xce93e7` (13,538,279) |
| eth_getBalance(relayer 0x90F7…b906) | `0x0` | `0x0` |
| eth_gasPrice | `0x5f5e100` (0.1 gwei) | `0x1dcd6500` (0.5 gwei) |
| web3_clientVersion | `nitro/vlocal…go1.25.12` | same |

- Elysium is an **Arbitrum Nitro (Orbit) chain**. It uses EIP-1559 (base fee about 0.1 gwei on testnet, priority fee 0), and gas estimates include the L1 data component.
- `ecrecover` precompile: verified. It correctly recovered Anvil #1 from a test signature.
- PUSH0 and MCOPY both execute, so the chain supports Cancun opcodes. The `paris` build target is still fine and stays.
- Deploy `eth_estimateGas`: settlement 1,015,249 gas and TestToken 565,457 gas. That's about 0.0002 HYPE in total at 0.1 gwei.
- **Relay limit to revisit:** `MAX_GAS_PER_TX=150000` was set for Anvil. Re-measure `settle` gas on testnet, since Nitro adds L1 calldata cost, and raise it if needed.
- Faucet `elysium.kinetiq.xyz/testnet-faucet` returned HTTP 429 to the sandbox. Use it from a normal browser.
- No explorer URL is confirmed yet, so contract source verification on an explorer is still open.

## Layout
- `contracts/src/ZKmallSettlement.sol`: EIP-712 intent → `safeTransferFrom(signer, recipient)`. No custody. The owner can only toggle tokens.
- `lib/crypto.ts`: ECDH P-256 + HKDF-SHA256 + AES-256-GCM. AAD binds chainId and contract.
- `lib/server/relay.ts`: decrypt → validate → verify sig → dedupe → rate limit → nonce/balance/allowance → simulate → gas caps → broadcast → receipt. State is in memory.
- `app/api/*`: relay routes. `app/` pages: `/`, `/app`, `/activity`.
- `scripts/`: `local-up.sh`, `e2e-relay.ts`, `relay-security.ts`, `e2e-browser.ts`, `build-preview.sh`.

## Run
```bash
git submodule update --init
cd zkmall && npm install
npm run local:up && npm run dev
npm run test:contracts && npm run test:relay && npm run e2e:relay
```
Toolchain notes: Foundry 1.5.1 and solc 0.8.28 (forge runs with `--offline`). TypeScript must stay on 5.x for Next 15. OpenZeppelin is pinned to 5.1.0 because of the `paris` EVM target. Import wagmi connectors from `@wagmi/core`, not `wagmi/connectors`, because the barrel pulls in Coinbase SDK and breaks the build. Playwright is used from the global install (`NODE_PATH=$(npm root -g)`).

## Next steps (in order)
1. Done: RPC, chain ID, EVM compatibility and gas were verified live (see above). Still open: the explorer URL.
2. Deploy the settlement contract to 99801 with a funded test relayer. Allow-list only a verified standard ERC-20.
3. Rerun the E2E suites against testnet, using `CHAIN_ID=99801` and `CHAIN_IS_LOCAL=false`.

## Do not
- Claim anonymity, ZK proofs or hidden balances. The relay operator sees decrypted intents, and settlements are public.
- Expose `/api/relay/submit` publicly without auth, persistent rate limits and a KMS-held relayer key.
- Commit `.env.local` or any real key.
