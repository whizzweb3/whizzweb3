# Codex handoff — ZKmall

## State (2026-12-01)
- **Phase: mainnet preparation. Nothing is deployed on any Elysium network.** No real funds have been spent and the relay is not publicly exposed. Not audited. Not production-ready.
- **Elysium testnet deployment was SKIPPED** by owner decision. Faucet funding can't be automated: Vercel bot challenge plus wallet connection, or mainnet-balance requirements. A local **mainnet-fork rehearsal** replaces it. Details and evidence: `docs/MAINNET_READINESS.md`.
- Relay security state is now **persistent**: `lib/server/store.ts`, Upstash Redis REST on the free tier, with atomic Lua scripts. Memory backend is for local Anvil only.
- Production gates on non-local chains:
  - refuses to start without a persistent store
  - refuses to start with an empty signer allowlist
  - `/api/relay/submit` returns 503 unless `RELAY_SUBMIT_ENABLED=true`.
- **UI is approved and frozen.** No page, component or style was changed in this phase.
- Tests (all passing):
  - 21 Foundry
  - 31 relay security (memory)
  - 31 relay security (Redis)
  - 27 store atomicity and persistence
  - 8 HTTP E2E
  - 9 browser E2E
  - 8 mainnet-fork production rehearsal E2E
- Local Anvil evidence: `docs/VERIFICATION.md`. Mainnet readiness evidence: `docs/MAINNET_READINESS.md`.
- Public static design preview (no relay, RPC or wallet): https://zkmall-preview.vercel.app, built by `scripts/build-preview.sh`.

## Target network: Kinetiq's Elysium (HYPE)
This is not Vulcan Forged's "Elysium" (1338/1339, PYR/LAVA), so don't import Elysium from `viem/chains`.

| | Mainnet | Testnet |
|---|---|---|
| Chain ID | 99901 | 99801 |
| RPC | https://rpc.elysium.kinetiq.xyz | https://testnet-rpc.elysium.kinetiq.xyz |
| Gas token | HYPE | HYPE (faucet needs a browser and a wallet) |
| Explorer | unconfirmed | unconfirmed |
| Client | Arbitrum Nitro (Orbit), EIP-1559 | same |
| Gas price (observed) | ≈ 0.5 gwei | ≈ 0.1 gwei |

Mainnet compatibility was verified live and read-only on 2026-12-01:
- PUSH0 and MCOPY are supported
- the ecrecover precompile is callable
- the constructor executes and the runtime size matches the artifact (4,107 bytes)
- `domainSeparator()` executes against mainnet state.

**Mainnet deploy cost estimate:** 1,062,586 gas (deploy plus one token), ≈ **0.00053 HYPE** at 0.5 gwei. Fund the deployer with about 0.003 HYPE.

Relayed `settle()` costs 66.7k gas warm and 100.9k cold, ≈ 0.00003–0.00005 HYPE each.

## Layout
- `contracts/src/ZKmallSettlement.sol`: EIP-712 intent → `safeTransferFrom(signer, recipient)`. No custody. The owner can only toggle tokens. Ownable2Step.
- `contracts/script/Deploy.s.sol`: local and testnet deploy, includes the test token.
- `contracts/script/DeployMainnet.s.sol`: settlement only. It enables the verified tokens in `SUPPORTED_TOKEN_LIST`, optionally starts a 2-step transfer to `FINAL_OWNER`, and works on chain 99901 only.
- `lib/crypto.ts`: ECDH P-256 + HKDF-SHA256 + AES-256-GCM. AAD binds chainId and contract.
- `lib/server/relay.ts` pipeline, in order:
  1. decrypt and validate, verify the signature
  2. persistent dedupe and claim
  3. nonce, balance and allowance checks; simulate; gas caps
  4. **atomic rate-plus-budget reserve**
  5. distributed-lock broadcast
  6. tracked record, then finalize-once spend settlement.
- `lib/server/store.ts`: `RedisStore` (Upstash REST, Lua) and `MemoryStore`.
- `lib/server/config.ts`: env config and production gates.
- `app/api/*`: relay routes. `app/` pages: `/`, `/app`, `/activity` (frozen).
- `scripts/`:
  - `local-up.sh`
  - `relay-security.ts` (`RELAY_TEST_STORE=redis` for the Redis backend)
  - `store-tests.ts`
  - `lib/upstash-shim.ts` (test-only Upstash REST front for a local redis-server)
  - `e2e-relay.ts` (the `E2E_*` env points it at any chain)
  - `e2e-browser.ts`
  - `mainnet-estimate.ts` (read-only)
  - `mainnet-deploy.sh` (dry run by default; broadcast needs an explicit authorization env)
  - `verify-bytecode.ts`
  - `testnet-deploy.sh` (unused, since testnet was skipped)
  - `build-preview.sh`
- `.env.mainnet.example`: the full production config (Vercel env vars). The submit switch is off by default.

## Run
```bash
git submodule update --init
cd zkmall && npm install
npm run local:up && npm run dev
npm run test:contracts && npm run test:relay && npm run test:relay:redis && npm run test:store && npm run e2e:relay
NODE_USE_ENV_PROXY=1 npx tsx scripts/mainnet-estimate.ts      # read-only mainnet check
bash scripts/mainnet-deploy.sh                                 # DRY RUN (needs .env.mainnet)
```
Toolchain notes:
- Foundry 1.5.1 and solc 0.8.28 (forge runs with `--offline`). OpenZeppelin is pinned to 5.1.0 because of the `paris` target.
- TypeScript stays on 5.x for Next 15.
- Import wagmi connectors from `@wagmi/core`.
- Playwright comes from the global install (`NODE_PATH=$(npm root -g)`).
- `redis-server` is needed for the Redis tests.
- In the cloud sandbox, Node's `fetch` needs `NODE_USE_ENV_PROXY=1` to reach external RPCs.

## Next steps (each needs explicit owner authorization)
1. Authorize the mainnet deploy. Fund a fresh deployer with about 0.003 HYPE. Choose verified token(s) and the final owner (a multisig). Then run `mainnet-deploy.sh` (dry run), then `--broadcast` with `ZKMALL_MAINNET_DEPLOY_AUTHORIZED`, then `verify-bytecode.ts`.
2. Connect Upstash Redis (free, Vercel Marketplace). Set the `.env.mainnet.example` vars in Vercel Production. Fund a dedicated relayer with the daily budget only.
3. Authorize relay exposure (`RELAY_SUBMIT_ENABLED=true`), allowlist still on. Make small first transfers and watch them.
4. Still open: explorer URL; KMS for the relayer key; auth on the submit endpoint; audit; the transitive `npm audit` advisories (see readiness doc).

## Do not
- Deploy to mainnet, spend real funds, or set `RELAY_SUBMIT_ENABLED=true` without the owner's explicit authorization.
- Empty `RELAY_ALLOWED_SIGNERS` on a real network (the relay refuses to start anyway).
- Claim anonymity, ZK proofs or hidden balances. The relay operator sees decrypted intents, and settlements are public.
- Change the approved UI.
- Commit `.env.local`, `.env.testnet*`, `.env.mainnet` or any real key.
