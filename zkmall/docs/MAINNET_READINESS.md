# Mainnet readiness: Elysium (Kinetiq, HYPE, chain 99901)

**Status (2026-12-01): prepared, not deployed.** No contract is deployed on any Elysium network. No real funds have been spent, and the relay is not publicly exposed. Mainnet deployment and relay exposure each need separate, explicit authorization from the project owner.

## Testnet deployment: SKIPPED

The project owner skipped the Elysium testnet phase on 2026-12-01. The reason was faucet funding. The official faucet (`elysium.kinetiq.xyz/testnet-faucet`) is behind a Vercel bot challenge and a wallet connection. Quicknode's faucet needs a mainnet balance. The HyperEVM-testnet bridge route needs a faucet with the same kind of requirement. Under the no-CAPTCHA-bypass, no-mainnet-assets rules, none of these could be automated.

The testnet deployer `0x1b84852cA534c16c7904FA8C3015a1328a7445Fc` was never funded and has deployed nothing. `scripts/testnet-deploy.sh` is still available if testnet is revisited.

**What stands in for testnet:** a full deployment and relay rehearsal on a **local Anvil fork of Elysium mainnet**. It runs against real mainnet state at block 14,193,300 and uses the real deploy script and the production relay configuration. A fork does not prove network-level behavior. It cannot show mempool behavior, sequencer inclusion, RPC rate limits or real L1 data pricing over time. The first mainnet transactions should therefore be small and closely watched.

## 1. Mainnet compatibility (live, read-only)

Run with `NODE_USE_ENV_PROXY=1 npx tsx scripts/mainnet-estimate.ts`. It uses only `eth_call` and `eth_estimateGas` with state overrides, so it needs no key and sends no transaction.

| Check | Result (2026-12-01T03:00Z) |
|---|---|
| chain id | 99901 |
| client | `nitro/vlocal+unknown-unknown/linux-amd64/go1.25.12` (Arbitrum Nitro / Orbit) |
| latest block | 14,192,711 |
| base fee / `eth_gasPrice` | 0.5011 gwei |
| PUSH0 (Shanghai) | supported |
| MCOPY (Cancun) | supported |
| ecrecover precompile | callable |
| constructor executes on mainnet state | yes, and the runtime is 4,107 bytes, matching the artifact `deployedBytecode` |
| `domainSeparator()` against mainnet state | executes (`0xfdad…fec6` at the override address) |

The contract is built for `paris` with solc 0.8.28 and OZ 5.1.0, so it does not depend on any post-paris opcode.

## 2. Deployment cost (live estimate, 0.5011 gwei)

| Step | Gas (`eth_estimateGas`, includes Nitro L1 component) | HYPE |
|---|---|---|
| Deploy `ZKmallSettlement` | 1,014,659 | ≈ 0.000508 |
| `setTokenSupport` (per token) | 47,927 | ≈ 0.000024 |
| **Total: deploy + 1 token** | **1,062,586** | **≈ 0.000532** |
| Budget at 3× gas price | | ≈ 0.0016 |
| Ownable2Step `transferOwnership` (optional) | ~ 48k | ≈ 0.000024 |

**Recommended deployer funding: 0.003 HYPE.** That covers the estimate with more than 5× headroom.

Per-transfer `settle()` gas on the mainnet fork was **100,893** for a first transfer, which is cold storage for a new recipient and a new signer nonce. A warm transfer is about **66,700**. At 0.5 gwei that is ≈ 0.00003–0.00005 HYPE per relayed transfer.

## 3. Persistent relay security controls

The in-memory relay state has been replaced by `lib/server/store.ts`, with two backends that share one interface and one set of semantics:

- **`RedisStore`** is used in production. It talks to Upstash Redis over the REST API; the free tier is enough. Every check-and-write runs as **one Lua script**, so each is atomic across serverless instances and survives restarts:
  - intent claim: `EXISTS`, then `HSET` and `EXPIRE` (one winner per intent hash)
  - **atomic reserve**: sliding-hour rate slot (ZSET) plus daily gas budget (`INCRBY`) in a single step
  - unreserve, used when a broadcast fails
  - finalize-once: `submitted` → `confirmed`/`failed` and the spend is settled to actual cost exactly once
  - lock release: compare-and-delete
- **`MemoryStore`** is for local Anvil only.

| Control | Before | Now |
|---|---|---|
| Duplicate suppression | per-process Map | persistent intent record (30 days), shared across instances |
| Per-signer rate limit | per-process array | atomic Redis ZSET sliding window |
| Daily gas budget | per-process counter | atomic reserve, then settle to actual (gwei, ceil) |
| Relayer nonce serialization | per-process promise queue | distributed lock (`SET NX PX`, token-checked release) |
| Transaction tracking | none | record lifecycle `processing → submitted → confirmed/failed` with tx hash, gas limit, reserved and actual gas, block; `tx → intent` index; `/api/relay/status` reconciles late receipts |
| Store failure | n/a | **fail closed**: an unreachable store or auth error makes the relay refuse to work |

**Production gates.** On any chain with `CHAIN_IS_LOCAL=false`, these are enforced in `lib/server/config.ts` and `relay.ts`:
1. The relay refuses to start without `UPSTASH_REDIS_REST_URL`/`TOKEN` (Vercel's `KV_REST_API_*` names are also accepted).
2. The relay refuses to start with an empty `RELAY_ALLOWED_SIGNERS`, so **the signer allowlist stays enabled**.
3. `/api/relay/submit` returns `503 relay_disabled` unless `RELAY_SUBMIT_ENABLED=true` (a kill switch, off by default).

The on-chain `Nonces` check is still the final replay protection regardless of store state.

## 4. Production deployment configuration

- `.env.mainnet.example` holds every production variable with conservative policy:
  - `MAX_GAS_PER_TX=300000` (settle measured at 66.7k–100.9k)
  - `MAX_GAS_PRICE_WEI=5e9` (10× current)
  - `DAILY_GAS_BUDGET_WEI=2e15` (0.002 HYPE/day, about 60 transfers)
  - 10 intents per signer per hour
  - deadline at most 15 minutes
  - submit switch off
- `contracts/script/DeployMainnet.s.sol` deploys the **settlement contract only**, with no test token. It enables only the tokens in `SUPPORTED_TOKEN_LIST` and requires each to have code. It can optionally start an Ownable2Step transfer to `FINAL_OWNER`, ideally a multisig, which then has to accept. It reverts on any chain other than 99901.
- `scripts/mainnet-deploy.sh`:
  - reads `.env.mainnet`, which is gitignored and must be `chmod 600`
  - checks that the chain id is 99901
  - **does a dry run by default**
  - with `--broadcast`, additionally requires `ZKMALL_MAINNET_DEPLOY_AUTHORIZED=I_AUTHORIZE_ELYSIUM_MAINNET_DEPLOYMENT` in the shell environment.
- `scripts/verify-bytecode.ts` compares on-chain runtime code against the artifact with immutables masked. Run it after deployment.

Free infrastructure:
- Vercel Hobby, for the Next.js app and API routes.
- Upstash Redis free tier, via the Vercel Marketplace. The integration injects `KV_REST_API_URL`/`KV_REST_API_TOKEN`.
- The public Kinetiq RPC.

There is no paid component.

## 5. Mainnet-fork rehearsal (local Anvil fork of 99901, block 14,193,300)

| Step | Result |
|---|---|
| `mainnet-deploy.sh` dry run | simulated settlement deploy, token enable and pending-owner transfer |
| `--broadcast` without authorization | **refused** (`ZKMALL_MAINNET_DEPLOY_AUTHORIZED unset`) |
| Wrong chain (Anvil 31337) | **refused** (`expected Elysium mainnet 99901`) |
| `--broadcast` with authorization, **on the fork** | settlement `0x84eA74d481Ee0A5332c457a4d796187F6Ba67fEB`; owner = deployer, `pendingOwner` = `FINAL_OWNER`, stand-in token enabled |
| `verify-bytecode.ts` | match (4,107 bytes, immutables masked); a negative control against a different contract correctly fails |
| Relay with `RELAY_SUBMIT_ENABLED=false` | `503 relay_disabled` |
| Relay E2E: production config, Redis store, allowlist on | **8/8** (below) |

E2E on the fork (`scripts/e2e-relay.ts`, Wallets A, B and relayer C, 42.5 tokens):

| Check | Result |
|---|---|
| B received 42.5 / A debited 42.5 | pass |
| tx sender is relayer C; C paid exactly gasUsed × price | pass |
| A's native balance unchanged (gasless for the user) | pass |
| duplicate returns the original tx, no new tx | pass |
| direct on-chain replay reverts `InvalidAccountNonce` | pass |
| B's balance unchanged after replays | pass |

- Fork tx `0x5e20fe5bf9a950a3b976a51e60f229f5e9787fcdbe5cf2809bbf4cbc0f1ae86b` (fork-only, **not on mainnet**). It used 100,893 gas at an effective 1.224981096 gwei.
- The Redis record shows `status=confirmed`, the tx hash and `gasUsed=100893`.
- The reservation of 155,558 gwei was settled to the actual 123,593 gwei, which is 100,893 × 1.224981096 rounded up.

## 6. Regression and security results (2026-12-01)

| Suite | Result |
|---|---|
| Foundry contract tests (incl. fuzz) | 21/21 |
| Relay security, memory store (`npm run test:relay`) | 31/31 |
| Relay security, Redis store via Upstash-REST shim (`npm run test:relay:redis`) | 31/31 |
| Store atomicity and persistence (`npm run test:store`) | 27/27 |
| HTTP E2E on Anvil (`e2e-relay.ts`) | 8/8 |
| Browser E2E, Playwright (`e2e-browser.ts`) | 9/9 |
| Mainnet-fork production rehearsal E2E | 8/8 |
| `tsc --noEmit`, `next build` | clean |

The Redis tests run the production `RedisStore` code (fetch → REST → Lua) against a real local `redis-server` behind `scripts/lib/upstash-shim.ts`. They cover:
- 50 concurrent reserves against a limit of 20 give exactly 20
- concurrent budget reserves never overspend
- 25 concurrent claims give 1 winner
- finalize applies exactly once
- the lock serializes holders
- state survives a client restart
- a bad token or an unreachable store fails closed.

**Dependency audit** (`npm audit --omit=dev`): 29 advisories (17 high, 12 moderate). All are transitive and pre-existing:
- `@walletconnect`/`@wagmi/connectors` (decode-uri-component, uuid)
- Next's pinned `postcss` (build-time)
- viem's `ws` (the websocket transport isn't used) and `zod`

The only fixes offered are breaking `--force` upgrades of wagmi/next, which would put the frozen UI at risk. Re-evaluate before public exposure.

## 7. Remaining before mainnet (owner actions in bold)

1. **Authorize mainnet deployment.**
2. **Fund a fresh mainnet deployer with about 0.003 HYPE** and a dedicated relayer with the daily budget (about 0.002 HYPE).
3. **Choose the supported mainnet token(s).** No verified plain ERC-20 on Elysium has been selected. Fee-on-transfer and rebasing tokens must not be used.
4. **Choose the final owner**, ideally a multisig.
5. **Connect Upstash Redis** (Vercel Marketplace, free) to the Vercel project, then set the variables from `.env.mainnet.example` as Production env vars.
6. **Authorize public relay exposure** (`RELAY_SUBMIT_ENABLED=true`), even with the allowlist on.
7. Still open: an Elysium block explorer URL for source verification and links.
8. Known gaps:
   - the relayer key is an env var (no KMS)
   - the submit endpoint has no authentication beyond the allowlist and limits
   - no independent audit has been done.

**This is not production-ready.**
