#!/usr/bin/env bash
# Elysium MAINNET deployment of ZKmallSettlement. SPENDS REAL HYPE when run with --broadcast.
#
#   bash scripts/mainnet-deploy.sh             # dry run: simulates against live mainnet, sends nothing
#   bash scripts/mainnet-deploy.sh --broadcast # real deployment; requires explicit authorization below
#
# Reads .env.mainnet (gitignored, chmod 600): MAINNET_DEPLOYER_KEY, optional SUPPORTED_TOKEN_LIST, FINAL_OWNER.
# Broadcast additionally requires ZKMALL_MAINNET_DEPLOY_AUTHORIZED=I_AUTHORIZE_ELYSIUM_MAINNET_DEPLOYMENT
# in the environment, set by the project owner at the time of deployment. Do not store it in a file.
set -euo pipefail
cd "$(dirname "$0")/.."
RPC=${MAINNET_RPC_URL:-https://rpc.elysium.kinetiq.xyz}
ENV_FILE=.env.mainnet
BROADCAST=false
[ "${1:-}" = "--broadcast" ] && BROADCAST=true

[ -f "$ENV_FILE" ] || { echo "missing $ENV_FILE (see .env.mainnet.example)"; exit 1; }
[ "$(stat -c %a "$ENV_FILE")" = "600" ] || { echo "$ENV_FILE must be chmod 600"; exit 1; }
set -a; source "$ENV_FILE"; set +a
: "${MAINNET_DEPLOYER_KEY:?MAINNET_DEPLOYER_KEY not set in $ENV_FILE}"

CHAIN=$(cast chain-id --rpc-url "$RPC")
[ "$CHAIN" = "99901" ] || { echo "RPC is chain $CHAIN, expected Elysium mainnet 99901"; exit 1; }
DEPLOYER=$(cast wallet address --private-key "$MAINNET_DEPLOYER_KEY")
BAL=$(cast balance "$DEPLOYER" --rpc-url "$RPC")
echo "deployer $DEPLOYER balance $(cast from-wei "$BAL") HYPE; tokens='${SUPPORTED_TOKEN_LIST:-}' final owner='${FINAL_OWNER:-deployer}'"

ARGS=(script contracts/script/DeployMainnet.s.sol:DeployMainnet --rpc-url "$RPC" --private-key "$MAINNET_DEPLOYER_KEY" --offline --slow)
if [ "$BROADCAST" = true ]; then
  if [ "${ZKMALL_MAINNET_DEPLOY_AUTHORIZED:-}" != "I_AUTHORIZE_ELYSIUM_MAINNET_DEPLOYMENT" ]; then
    echo "REFUSING: mainnet broadcast not authorized (ZKMALL_MAINNET_DEPLOY_AUTHORIZED unset)"; exit 2
  fi
  echo ">>> BROADCASTING TO ELYSIUM MAINNET <<<"
  forge "${ARGS[@]}" --broadcast
  echo "Next: npx tsx scripts/verify-bytecode.ts $RPC ZKmallSettlement=<SETTLEMENT>"
else
  echo "DRY RUN (simulation only, nothing is sent)"
  forge "${ARGS[@]}"
fi
