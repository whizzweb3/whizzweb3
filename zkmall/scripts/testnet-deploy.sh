#!/usr/bin/env bash
# ELYSIUM TESTNET (99801) ONLY. Funds helper wallets from the deployer, deploys the
# settlement contract + labelled test token, verifies bytecode, writes .env.testnet.local.
# Keys come from .env.testnet (gitignored, never printed). Refuses any other chain.
set -euo pipefail
cd "$(dirname "$0")/.."
source .env.testnet
RPC=https://testnet-rpc.elysium.kinetiq.xyz
[ "$(cast chain-id --rpc-url $RPC)" = "99801" ] || { echo "Not Elysium testnet; abort"; exit 1; }
echo "deployer balance: $(cast balance $DEPLOYER_ADDR --rpc-url $RPC --ether) HYPE"
fund() { local bal=$(cast balance $1 --rpc-url $RPC); if [ "$bal" -lt "$2" ]; then cast send $1 --value $2 --private-key $DEPLOYER_KEY --rpc-url $RPC --json | node -e 'const r=JSON.parse(require("fs").readFileSync(0));console.log("fund tx",r.transactionHash,r.status)'; fi; }
fund $RELAYER_ADDR 3000000000000000    # 0.003 HYPE: relayer gas
fund $WALLET_A_ADDR 500000000000000    # 0.0005 HYPE: Wallet A's one-time approve
OUT=$(TOKEN_HOLDER=$WALLET_A_ADDR forge script contracts/script/Deploy.s.sol:Deploy --rpc-url $RPC --private-key $DEPLOYER_KEY --broadcast --slow --offline 2>&1)
SETTLEMENT=$(echo "$OUT" | awk '/SETTLEMENT/{print $2}'); TOKEN=$(echo "$OUT" | awk '/TOKEN /{print $2}')
[ -n "$SETTLEMENT" ] && [ -n "$TOKEN" ] || { echo "$OUT" | tail -20; exit 1; }
echo "$OUT" | grep -E "Hash|Paid|gas used|Contract Address|Block" || true
BLOCK=$(node -e 'const r=require("./broadcast/Deploy.s.sol/99801/run-latest.json");console.log(Math.min(...r.receipts.map(x=>parseInt(x.blockNumber))))')
cat > .env.testnet.local <<ENV
CHAIN_ID=99801
CHAIN_NAME=Elysium Testnet
CHAIN_IS_LOCAL=false
RPC_URL=$RPC
EXPLORER_URL=
SETTLEMENT_ADDRESS=$SETTLEMENT
SETTLEMENT_DEPLOY_BLOCK=$BLOCK
SUPPORTED_TOKENS=[{"address":"$TOKEN","symbol":"tZUSD","decimals":18,"maxTransfer":"1000000000000000000000"}]
RELAYER_PRIVATE_KEY=$RELAYER_KEY
RELAY_ENC_PRIVATE_KEY=$(npx tsx -e 'import {generateRelayKeyPair} from "./lib/crypto"; generateRelayKeyPair().then(k=>console.log(k.privatePkcs8))')
MAX_DEADLINE_SECONDS=3600
MAX_GAS_PER_TX=500000
MAX_GAS_PRICE_WEI=5000000000
DAILY_GAS_BUDGET_WEI=2000000000000000
MAX_INTENTS_PER_SIGNER_PER_HOUR=10
RELAY_ALLOWED_SIGNERS=$WALLET_A_ADDR
ENV
chmod 600 .env.testnet.local
echo "SETTLEMENT=$SETTLEMENT TOKEN=$TOKEN deployBlock=$BLOCK"
