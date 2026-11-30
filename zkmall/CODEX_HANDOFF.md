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

The values come from public docs (Kinetiq, Chainlist, Quicknode, Dwellir). The build sandbox couldn't reach the RPCs, so **call `eth_chainId` on each before using them**. Defined in `lib/chains.ts`.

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
1. From a machine with network access, confirm the Elysium testnet RPC returns chain ID 0x185d9. Also check EVM version support (PUSH0?), `ecrecover`, and whether gas is legacy or EIP-1559. Confirm the explorer URL.
2. Deploy the settlement contract to 99801 with a funded test relayer. Allow-list only a verified standard ERC-20.
3. Rerun the E2E suites against testnet, using `CHAIN_ID=99801` and `CHAIN_IS_LOCAL=false`.

## Do not
- Claim anonymity, ZK proofs or hidden balances. The relay operator sees decrypted intents, and settlements are public.
- Expose `/api/relay/submit` publicly without auth, persistent rate limits and a KMS-held relayer key.
- Commit `.env.local` or any real key.
