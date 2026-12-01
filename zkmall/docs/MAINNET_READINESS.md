# Mainnet readiness: Elysium (Kinetiq, HYPE, chain 99901)

**Status (2026-12-01): pre-deployment preparation complete; not deployed.** See §8 for the final review and the remaining owner decisions. No contract is deployed on any Elysium network. No real funds have been spent, and the relay is not publicly exposed. Mainnet deployment and relay exposure each need separate, explicit authorization from the project owner.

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
3. ~~Choose the supported mainnet token(s).~~ Done: WHYPE is recommended (§8.1).
4. **Choose the final owner**, ideally a multisig.
5. **Connect Upstash Redis** (Vercel Marketplace, free) to the Vercel project, then set the variables from `.env.mainnet.example` as Production env vars.
6. **Authorize public relay exposure** (`RELAY_SUBMIT_ENABLED=true`), even with the allowlist on.
7. Explorer: the official base URL `https://elysium.kinetiq.xyz/explorer` is linked from the Kinetiq docs. Its path format and source verification are unverified because it's behind a bot challenge.
8. Known gaps:
   - the relayer key is an env var (no KMS)
   - the submit endpoint has no authentication beyond the allowlist and limits
   - no independent audit has been done.

**This is not production-ready.**

## 8. Final pre-deployment preparation (2026-12-01)

### 8.1 Tokens on Elysium mainnet

**Source:** Kinetiq's official contract list at `https://elysium.kinetiq.xyz/docs/contract-addresses` ("last updated November 9, 2026"). It warns: "look-alike tokens exist, so check the address". Every value below was then checked live over RPC against chain 99901.

| Token | Address (official) | Live: name / symbol / decimals | Supply (live) | Proxy / admin |
|---|---|---|---|---|
| **WHYPE** | `0xbA876237B0F021A6c6D852d6c26E107997cC5E81` | WHYPE / WHYPE / 18 | 76,868.02 | EIP-1967 transparent proxy. Impl `0xf098387f303b6bbfe9da7cb16f70639b76430542`, admin `0xdeae688c60778379f98f3e29c7e94d6e3934a30a` |
| **USDC** | `0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65` | USDC / USDC / 6 | 4,954,960.22 | Arbitrum standard bridged ERC-20 (beacon proxy). Beacon `0x659f…625e`, impl `0xbD08…EfD6`, beacon owner `0xce4C…42b9`. `l2Gateway()` = official ERC-20 gateway `0x5DC8…aF1f` |
| kHYPE (third-party source only) | `0x2488…E9d0` | Kinetiq Staked HYPE / kHYPE / 18 | 120,930.39 | Not on the official Elysium list, so **not used** |

The official list also confirms these standard contracts on Elysium:
- Multicall3 `0xcA11…CA11`
- Permit2 `0x0000…8BA3`
- Safe 1.3.0: GnosisSafeL2 `0x3E5c…D36E`, ProxyFactory `0xa6B7…6AB2`

Bytecode is present at each of these addresses (checked live).

**Transfer behavior.** `npm run test:tokens:fork` runs on a local fork of mainnet at block 14,197,999 and passed **17/17**. It covers:
- WHYPE wraps HYPE 1:1 and unwraps.
- `approve` and `transfer` return `true` for both tokens.
- Settlement through `ZKmallSettlement` works for both: WHYPE took 87,872 gas, USDC 90,810.
- **Balance deltas are exact for both, so there is no fee-on-transfer.**
- Balances don't change across 50 blocks and +1 day, so there is no rebasing.
- Replay reverts for both.

USDC was minted on the fork by impersonating the official gateway; this exists only on the fork.

**Recommendation: WHYPE as the first and only supported asset.**
- It is the chain's canonical wrapped gas token, listed first in the official docs.
- It has 18 decimals, is plain ERC-20, has no fees and doesn't rebase.
- Anyone can obtain it 1:1 from HYPE with no bridge and no third-party issuer.
- Keep the initial per-transfer cap at 0.01 WHYPE in `.env.mainnet.example`.

Caveats:
- It's **upgradeable**: the proxy admin is controlled by Kinetiq, so ZKmall inherits that trust.
- Users pay gas for two transactions themselves, once each: the wrap and the approve.

USDC is verified and a suitable second asset, but it isn't enabled. It is also upgradeable, through the beacon owner, and depends on the bridge.

### 8.2 Dependency advisories: individual review

`npm audit --omit=dev` reported 29 entries. Only 5 are root advisories; the other 24 are packages flagged only because they depend on one of those 5. The browser bundle check (`.next/static`) shows that none of the WalletConnect, MetaMask SDK, Reown, `query-string`, `decode-uri-component`, `ws` or `zod` code is shipped. The app imports only the `injected` and `mock` connectors from `@wagmi/core`, and the server relay uses only viem's HTTP transport.

| Root advisory | Reached via | Exploitable in ZKmall? | Action |
|---|---|---|---|
| **postcss** ≤ 8.5.22 (XSS in stringify, file read via attacker CSS) | `next` (build-time CSS) | No. It processes only our own CSS at build time. | **Fixed**: npm override `postcss@<8.5.23 → 8.5.34`. The compiled CSS hash is byte-identical, so the UI is unchanged. |
| **ws** 8.0.0–8.20.1 (memory disclosure, fragment DoS) | nested viem 2.23.2 under `@walletconnect/utils` / `@reown/*` | No. Not imported or bundled. ZKmall's own viem uses ws 8.21.0, which is outside the range and only used for WebSocket transport, which we don't use. | Not fixed: the copies are pinned exactly and unreachable. Fixing would mean the wagmi 3 major upgrade. |
| **zod** < 4.6.6 (oversized collection DoS) | abitype, `@reown/appkit-wallet` | No. ZKmall doesn't use zod; relay input is parsed and length-bounded by hand (16 KB body cap). | Not fixed: needs a zod 3→4 major upgrade in dependencies. |
| **decode-uri-component** ≤ 0.5.0 via **query-string** (decoding DoS) | `@walletconnect/utils` | No. WalletConnect isn't imported or bundled. | Not fixed: unreachable, and the only fix is the wagmi 3 major upgrade. |
| **uuid** < 11.1.1 (bounds check when `buf` is passed) | MetaMask SDK, WalletConnect | No. Not bundled, and ZKmall never calls uuid. | Not fixed: needs a major upgrade. |

The remaining 24 entries inherit these five: `@coinbase/cdp-sdk`, `@gemini-wallet/core`, `@metamask/*`, `@reown/*`, `@wagmi/connectors`, `@walletconnect/*`, `abitype`, `next`, `viem`, `wagmi`. After the fix the audit reports 27; `postcss` and `next` cleared.

**Conclusion:** no exploitable advisory remains in shipped or executed code. Re-run the bundle check after any change to the imports in `lib/wagmi.ts`.

### 8.3 Upstash Redis via Vercel: blocked on owner permission

- Checked with the Vercel tools on team `team_AN41MLgRtUrEgoYNUNtnRpqS`. The Upstash integration isn't installed; only Neon is.
- The Upstash "Free" plan exists: $0, no payment method, 500K commands a month, 250 MB, one database per account.
- None of the available tools can install a Marketplace integration or accept a provider's terms. That needs the owner in the Vercel dashboard: Marketplace → Upstash → Redis → Free plan, connected to the production project. The integration then injects `KV_REST_API_URL`/`KV_REST_API_TOKEN`, which the relay already accepts.
- **Hosted verification is therefore not yet done.** `npm run check:hosted-store` is ready. Against the real instance it runs PING, concurrent Lua reserve, atomic claim, the lock and invalid-token rejection, then deletes its keys. It passed against the local shim. Running it from this sandbox also needs the database's hostname allowed in the cloud environment's network policy.

### 8.4 Wallet management

| Role | Key lives | Generated | Exposure |
|---|---|---|---|
| **Owner** (contract admin: can only toggle supported tokens) | **the owner's own wallet or a Safe on Elysium (Safe 1.3.0 is deployed). Never in this environment.** | by the owner | Set as `FINAL_OWNER`. The deploy script starts an Ownable2Step transfer and the owner sends `acceptOwnership()` (about 30k gas). |
| Deployer | `.env.mainnet` (mode 600, gitignored) in the deploying session | `scripts/mainnet-wallets.sh`, **just before** deploying | Single use. Leftover is swept to the owner afterwards and the file is deleted. Until ownership is accepted the deployer remains owner, and the only power that grants is toggling tokens. |
| Relayer | Vercel **Sensitive** env var `RELAYER_PRIVATE_KEY` | same script | Holds the daily budget only (0.002 HYPE). Rotate by generating a new key, then re-funding. |
| Verify wallets A/B | `.env.mainnet` | same script | Hold tiny amounts for the first controlled transfer, then get swept. |

`mainnet-wallets.sh` behaves as follows:
- creates fresh keys with `cast wallet new`
- prints addresses only
- refuses to overwrite existing keys
- hard-fails if any generated address matches a testnet or Anvil key
- writes the file with mode 600.

It was tested in a scratch directory; those keys were deleted and never funded. **No mainnet keys exist yet.** They are generated at deployment time on purpose, because the cloud container is ephemeral and keys made in advance could be lost along with any funds sent to them.

### 8.5 Recommended HYPE funding

Gas is priced at the live 0.5032 gwei. Gas amounts are live `eth_estimateGas` results or fork measurements.

| Wallet | Covers | Gas | Cost at 0.5 gwei | **Fund** |
|---|---|---|---|---|
| Deployer | deploy 1,014,659 + enable WHYPE 47,927 + transferOwnership ≈ 50,000 + sweep 21,000 | 1,133,586 | 0.00057 | **0.0020** (3.5× headroom) |
| Verify wallet A | wrap 58,459 + approve 54,003 + sweep 21,000, plus **0.001 HYPE wrapped and sent to B (recoverable)** | 133,462 | 0.00007 | **0.0013** |
| Relayer | first-day sponsorship budget (`DAILY_GAS_BUDGET_WEI`). Verification uses about 3 settles × ≈101k gas ≈ 0.00015 | — | — | **0.0020** |
| Owner (existing wallet) | `acceptOwnership()` | ≈ 30,000 | 0.000015 | **≥ 0.0001** (if not already held) |
| **Total** | | | | **≈ 0.0054 → recommend 0.006 HYPE** |

Expected actual spend is about 0.0009 HYPE. The rest stays recoverable: the deployer and wallet A are swept, B's WHYPE is returned, and the relayer keeps unused budget.

### 8.6 Final security and deployment readiness review

| Area | Status |
|---|---|
| Contract | Unchanged since the reviewed version. 21/21 Foundry tests. Mainnet opcodes, constructor and `domainSeparator()` verified live. Bytecode-match tooling verified on the fork, with a negative control. |
| Token | WHYPE verified against official docs and live RPC. Fork-tested 17/17. Upgradeability trust is documented. |
| Relay controls | Persistent atomic store (27/27). Relay security suites 31/31 on both the memory and Redis stores, stable on fresh chains after fixing two order-dependent test cases (the relay itself was correct). Fails closed without the store or allowlist. **Submissions disabled** (`RELAY_SUBMIT_ENABLED=false`). |
| E2E | HTTP 8/8. Browser 9/9. Mainnet-fork production rehearsal 8/8. |
| Deployment safety | The script does a dry run by default, checks chain = 99901, and needs an explicit authorization variable to broadcast. Ownable2Step goes to an owner-held wallet. |
| Keys | No mainnet keys exist yet. The generator is ready, and the testnet/dev reuse guard is tested. The owner key never enters the environment. |
| Dependencies | postcss fixed. The remaining advisories are unreachable (§8.2). |
| UI | Unchanged. No `app/` or `components/` file was modified, and the compiled CSS is byte-identical. |
| Infrastructure cost | $0: Vercel Hobby, Upstash Free, public RPC. |

**Remaining gaps, accepted for a controlled launch with allowlisted signers but not for an open public relay:**
- the relayer key is in an env var rather than a KMS
- the submit endpoint has no authentication beyond the allowlist and limits
- no independent audit
- the explorer path format is unverified.

**Not production-ready for open public use.**

**Blocking owner actions:**
1. Install Upstash (Free) from the Vercel Marketplace.
2. Choose the owner: your own wallet address, or a Safe and its signers.
3. Authorize the mainnet deployment and provide about 0.006 HYPE once the addresses are generated.

## 9. Custody, recovery and owner independence (2026-12-01)

### 9.1 Owner control is independent of the deployer
`DeployMainnet.s.sol` now passes `FINAL_OWNER` to the **constructor**. The deployer hot key is never owner, never pending owner, and holds no power over the contract at any moment. Losing or leaking that key cannot affect control. The script refuses to run when:
- `FINAL_OWNER` is missing
- `FINAL_OWNER` equals the deployer
- `FINAL_OWNER` carries an EIP-7702 delegation (`0xef0100…` code).

It prints the owner's one follow-up action: `setTokenSupport(WHYPE, true)`, calldata `0x0c6a753f000000000000000000000000ba876237b0f021a6c6d852d6c26e107997cc5e810000000000000000000000000000000000000000000000000000000000000001`.

Fork test results (Anvil fork of 99901):
- `owner()` = FINAL_OWNER and `pendingOwner()` = 0 right after deployment
- the deployer calling `setTokenSupport` reverts with `OwnableUnauthorizedAccount` (`0x118cdaa7`)
- the owner sending the printed calldata succeeds and `supportedToken(WHYPE)` becomes true
- the bytecode matches.

**Finding:** on Elysium mainnet, Anvil dev account #5 (`0x9965…A4dc`) already carries an EIP-7702 delegation. A plain HYPE transfer to it succeeded on the fork, yet the address gained 0: the delegated code forwards incoming funds elsewhere. Public dev keys are hostile on live chains, which is why both scripts now refuse a delegated owner.

### 9.2 Hot keys survive container expiry
- **Where:** the hot keys (deployer, relayer, verify A/B, relay decryption key) are encrypted env vars on the Vercel project `zkmall-relay` (`prj_A5uiyJzVia6uta3PreSiTCg7wVQP`, team `team_AN41MLgRtUrEgoYNUNtnRpqS`). The project has no Git connection and no deployments, and preview deployments are disabled.
- **Targets:** deployer and verify keys are **Development only**, so they are never injected into any deployment. The relayer key and the decryption key are Production (the runtime needs them) plus Development (recovery).
- **Transfer path:** `scripts/key-custody.ts` sends the keys container → Vercel API directly. The Vercel token is a sandbox network secret injected by the proxy. **No key value ever appeared in the chat transcript or the logs**; the scripts print only addresses and truncated hashes.
- **Proof:**
  - `backup` stored all 5 keys
  - re-running it was idempotent
  - `verify` restored to a temp file and matched every address against the public manifest `docs/mainnet-addresses.json`
  - **simulated container loss:** after deleting the local `.env.mainnet`, `restore` rebuilt it from Vercel alone and every key matched the manifest.
- **Recovery in any new session:** `NODE_USE_ENV_PROXY=1 npx tsx scripts/key-custody.ts restore`, then `verify`.
- **Residual trust:** anyone with access to the Vercel team can read these hot keys. Mitigations:
  - small balances (≤ 0.002 HYPE each)
  - an immediate sweep after use
  - keys that never govern the contract.

Turn on 2FA for the Vercel account.

| Role | Address | Funded | Custody |
|---|---|---|---|
| Deployer (single use) | `0x47A4b500F050BcbF742C4c9E5fd32B105B3F4406` | no | Vercel (dev) |
| Relayer | `0x71Db843d53c8dB3EE6Ece0cc2bcA3a99BDeffC78` | no | Vercel (prod + dev) |
| Verify A | `0xeCD30fa0EDc05F6dea8f6cEff9182437C7ca995a` | no | Vercel (dev) |
| Verify B | `0x4CA631c121bD17A61d30149992D272c1168C93Af` | no | Vercel (dev) |
| Owner | **your decision**: own wallet or Safe | — | yours only |

### 9.3 Sweep
`scripts/mainnet-sweep.sh` returns leftover HYPE from the deployer and verify wallets to `FINAL_OWNER`; it never touches the relayer.
- It does a dry run by default. Broadcast needs `--broadcast` plus the authorization variable.
- **Gas is estimated per recipient** instead of assuming 21,000. A Safe or other contract owner needs about 40–48k.
- It fails loudly unless the receipt status is success.
- It refuses a 7702-delegated owner.

Fork test: an EOA recipient received the funds. A contract recipient succeeded only after the gas-estimation fix, because the earlier version reverted under a fixed 21,000 limit while still reporting success; that bug is now fixed and covered.

### 9.4 Mainnet dry run (preliminary, live state, no broadcast)
Run with the real, unfunded deployer `0x47A4…4406` and a placeholder owner `0x…dEaD`.

Result:
- simulation complete
- predicted settlement address **`0xB3b85EFF3E6608402AfF3f198c2a1084c1CbDE2d`** (deployer nonce 0)
- 1,306,721 gas at forge's padded 1.002 gwei, ≈ 0.0013 HYPE, inside the 0.002 deployer allocation.

The final dry run is repeated with your real `FINAL_OWNER` after Upstash is connected.

### 9.5 Updated funding
The owner's single action is now `setTokenSupport` (≈ 48k gas ≈ 0.000024 HYPE) instead of `acceptOwnership`. Totals are unchanged at **≈ 0.006 HYPE**: deployer 0.002, verify A 0.0013, relayer 0.002, owner ≥ 0.0001.

## 10. Deployment checklist: what requires your approval

| # | Step | Who | Needs your approval? |
|---|---|---|---|
| 1 | Install Upstash Redis (Free) from the Vercel Marketplace and connect it to project **zkmall-relay** | **you** (dashboard) | **yes**: accepting the provider's terms |
| 2 | Allow the Upstash host in this cloud environment, then `npm run check:hosted-store` against the real instance | Claude | yes, an approval prompt for one network host |
| 3 | Decide the owner: your own wallet address (undelegated) or a Safe on Elysium and its signers | **you** | **yes**: ownership decision |
| 4 | Final dry run with the real `FINAL_OWNER` (`mainnet-deploy.sh`, no broadcast) | Claude | no |
| 5 | Fund the addresses in §9.2: deployer 0.002, verify A 0.0013, relayer 0.002 HYPE | **you** | **yes**: real funds |
| 6 | Broadcast deployment (`--broadcast` + authorization variable), then `verify-bytecode.ts` | Claude | **yes**: explicit "authorize mainnet deployment" |
| 7 | Send `setTokenSupport(WHYPE, true)` from the owner wallet (calldata above) | **you** (owner wallet) | yes, your signature |
| 8 | Controlled verification: A wraps 0.001 HYPE, approves, and one relayed 0.001 WHYPE transfer to B, run through a local relay with the production config (not public) | Claude | **yes**: part of the authorization in step 6 |
| 9 | Sweep the deployer and verify wallets to the owner | Claude | yes (authorization variable) |
| 10 | Deploy the relay to Vercel (zkmall-relay) with `RELAY_ALLOWED_SIGNERS` = your wallets and **`RELAY_SUBMIT_ENABLED=false`** | Claude | **yes**: separate approval |
| 11 | Enable submissions for allowlisted wallets only (`RELAY_SUBMIT_ENABLED=true`, allowlist stays mandatory) | — | **yes**: separate, later approval. Not requested now |
