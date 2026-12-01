# ZKmall — local MVP

Gas-sponsored, encrypted transaction relay. A user signs an EIP-712 transfer intent, the browser encrypts it to the relay's public key, the relay decrypts, validates, simulates and submits it, paying the gas. The settlement contract checks the signature and moves ERC-20 tokens straight from signer to recipient.

**Status:** mainnet preparation. Verified on local Anvil and on a local fork of Elysium mainnet. **Not deployed on any Elysium network**, because the testnet deployment was skipped (faucet funding could not be automated). Not audited. Not production-ready. See [`docs/MAINNET_READINESS.md`](docs/MAINNET_READINESS.md).

## What it does and does not do

| Does | Does not |
|---|---|
| Lets the relayer pay settlement gas | Make transfers anonymous |
| Encrypts the signed instruction in the browser (application layer, on top of HTTPS) | Hide balances or amounts on-chain |
| Binds every field to chain and contract (EIP-712), single-use nonce, deadline | Use zero-knowledge proofs |
| Stays non-custodial (tokens go signer → recipient) | Hide anything from the relay operator, who decrypts the instruction |

The first transfer for each token needs a normal `approve` transaction that **the user pays gas for**. No permit (EIP-2612) path in this MVP.

## Architecture

```
browser (Next.js + wagmi/viem)
  sign EIP-712 TransferIntent ──► encrypt (ECDH P-256 → HKDF-SHA256 → AES-256-GCM, AAD = chainId+contract)
        │ POST /api/relay/submit  {v, alg, epk, iv, ct}
        ▼
Next.js API routes (lib/server/relay.ts)
  decrypt → schema check → token/amount/recipient/deadline policy → verifyTypedData
  → dedupe by intent hash → per-signer rate limit → on-chain nonce/balance/allowance
  → simulate → estimate gas (cap) → gas price cap → daily budget → broadcast (relayer key) → receipt
        ▼
ZKmallSettlement.sol  (EIP712 + Nonces + ReentrancyGuard + SafeERC20 + Ownable2Step)
  settle(intent, sig): supported token, valid recipient, amount>0, not expired,
  ECDSA recover == signer, _useCheckedNonce, safeTransferFrom(signer → recipient), emit IntentSettled
```

- `contracts/src/ZKmallSettlement.sol`: settlement contract. Owner can only toggle supported tokens. No upgradeability, no custody, no arbitrary calls.
- `contracts/src/TestToken.sol`: local test ERC-20 (tZUSD).
- `lib/crypto.ts`: hybrid encryption (Web Crypto only, same code in browser and Node).
- `lib/intent.ts`: EIP-712 types, ABI, shared types.
- `lib/server/relay.ts`: relay pipeline. `lib/server/config.ts`: env config.
- `app/`: `/` landing, `/app` send flow, `/activity` on-chain `IntentSettled` events, `/api/*` relay.
- `components/HeroSculpture.tsx`: procedural three.js hero with a CSS fallback. Respects reduced motion.

Relay security state (dedupe, per-signer rate limit, daily gas budget, broadcast lock, transaction records) is in `lib/server/store.ts`. In production it lives in Upstash Redis on the free tier, where every check-and-write is a single atomic Lua script. Local Anvil uses an in-memory backend with the same semantics. On non-local chains the relay refuses to start without the persistent store or a signer allowlist. It also rejects submissions unless `RELAY_SUBMIT_ENABLED=true`. On-chain nonces remain the final replay protection.

## Setup (local Anvil)

Run `git submodule update --init` (forge-std). Requirements: Node 20+, Foundry (`forge`, `anvil`, `cast`), solc 0.8.28 available to forge.

```bash
npm install
npm run local:up        # starts anvil (31337), deploys contracts, writes .env.local
npm run dev             # http://localhost:3000
```

In `/app`, connect **Anvil test wallet A** (local dev account #1, which holds the test tokens). Send to wallet B `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC`. A browser wallet (MetaMask) also works: add network RPC `http://127.0.0.1:8545`, chain 31337, and import Anvil account #1's public dev key.

Wallets: A = Anvil #1 (token owner), B = Anvil #2 (recipient), C = Anvil #3 (relayer, `RELAYER_PRIVATE_KEY`). Anvil #0 deploys and owns the contract.

## Tests

```bash
npm run test:contracts                  # 21 Foundry tests incl. fuzz
npm run test:relay                      # 31 relay security tests, in-process against Anvil (memory store)
npm run test:relay:redis                # same 31 against the Redis store (needs redis-server)
npm run test:store                      # 27 store atomicity/persistence tests, both backends
npm run e2e:relay                       # A/B/C end-to-end over HTTP (dev server running)
NODE_PATH=$(npm root -g) npm run e2e:browser   # Playwright UI flow + screenshots (needs global playwright)
npm run typecheck
```

Latest results and transaction hashes: [`docs/VERIFICATION.md`](docs/VERIFICATION.md).

## Configuration

See `.env.example`. Secrets (`RELAYER_PRIVATE_KEY`, `RELAY_ENC_PRIVATE_KEY`) are server-only and never use the `NEXT_PUBLIC_` prefix. Sponsorship policy: `MAX_GAS_PER_TX`, `MAX_GAS_PRICE_WEI`, `DAILY_GAS_BUDGET_WEI`, `MAX_INTENTS_PER_SIGNER_PER_HOUR`, per-token `maxTransfer`, optional `RELAY_ALLOWED_SIGNERS` allowlist for controlled testing.

## Elysium (Kinetiq, HYPE)

Target: Kinetiq's Elysium, an EVM chain using HYPE for gas and settling to Hyperliquid's HyperEVM. Not the unrelated Vulcan Forged "Elysium" (chain IDs 1338/1339, PYR/LAVA), which some registries and viem's bundled `elysiumTestnet` refer to.

| | Mainnet | Testnet |
|---|---|---|
| Chain ID | 99901 (0x1863d) | 99801 (0x185d9) |
| Public RPC | `https://rpc.elysium.kinetiq.xyz` | `https://testnet-rpc.elysium.kinetiq.xyz` |
| Native currency | HYPE (18) | HYPE (18), faucet at elysium.kinetiq.xyz |
| Explorer | unconfirmed (`elysium.kinetiq.xyz/explorer` per providers) | unconfirmed (`testnet.elysium.kinetiq.xyz` per one source) |

Defined in `lib/chains.ts`. Mainnet compatibility was verified live and read-only (`scripts/mainnet-estimate.ts`): PUSH0, MCOPY, ecrecover, the constructor and `domainSeparator()` all execute. The estimated deploy cost is about 0.00053 HYPE. The explorer URL is still unconfirmed.

Production config is in `.env.mainnet.example`. The deploy goes through `scripts/mainnet-deploy.sh`, which does a dry run by default and needs an explicit authorization env var to broadcast. **Testnet deployment was skipped.**

## Public design preview

`bash scripts/build-preview.sh` builds a static, frontend-only site into `out/`. It has no API routes, no RPC and no wallet connection, and every page carries a "not live" banner.

## Known limitations

- The relay operator sees decrypted instructions. Settled transfers are public.
- No authentication on the relay endpoint beyond the mandatory allowlist (on real networks), rate and budget limits. Submissions stay off until explicitly enabled.
- Transitive `npm audit` advisories (wagmi/WalletConnect, Next's postcss, viem's ws/zod) are unresolved because the only fixes are breaking upgrades.
- The relayer is a hot key in an env var. Use a KMS/HSM before any real deployment.
- Only plain ERC-20s are supported. Fee-on-transfer and rebasing tokens must not be allow-listed.
- Signatures are ECDSA only (no ERC-1271 smart-contract wallets).
- No independent audit.
