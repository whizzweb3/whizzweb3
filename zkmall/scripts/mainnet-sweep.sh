#!/usr/bin/env bash
# Return leftover native HYPE from the single-use hot wallets (deployer, verify A/B) to FINAL_OWNER.
# Dry run by default (prints balances and amounts). Broadcast requires --broadcast AND
# ZKMALL_MAINNET_DEPLOY_AUTHORIZED=I_AUTHORIZE_ELYSIUM_MAINNET_DEPLOYMENT. Never touches the relayer.
#   bash scripts/mainnet-sweep.sh [--broadcast]
set -euo pipefail
cd "$(dirname "$0")/.."
RPC=${MAINNET_RPC_URL:-https://rpc.elysium.kinetiq.xyz}
ENV_FILE=${MAINNET_ENV_FILE:-.env.mainnet}
[ -f "$ENV_FILE" ] || { echo "missing $ENV_FILE (restore: npx tsx scripts/key-custody.ts restore)"; exit 1; }
set -a; source "$ENV_FILE"; set +a
: "${FINAL_OWNER:?FINAL_OWNER must be set (owner-held wallet)}"
[ "$(cast chain-id --rpc-url "$RPC")" = "99901" ] || { echo "not Elysium mainnet"; exit 1; }
OWNER_CODE=$(cast code "$FINAL_OWNER" --rpc-url "$RPC")
case "$OWNER_CODE" in 0xef0100*) echo "REFUSING: FINAL_OWNER $FINAL_OWNER has an EIP-7702 delegation ($OWNER_CODE); use an undelegated wallet or a Safe"; exit 3;; esac
BROADCAST=false; [ "${1:-}" = "--broadcast" ] && BROADCAST=true
if [ "$BROADCAST" = true ] && [ "${ZKMALL_MAINNET_DEPLOY_AUTHORIZED:-}" != "I_AUTHORIZE_ELYSIUM_MAINNET_DEPLOYMENT" ]; then
  echo "REFUSING: sweep broadcast not authorized"; exit 2
fi
GP=$(cast gas-price --rpc-url "$RPC"); FEE=$((GP * 13 / 10))
FAILED=0
for V in MAINNET_DEPLOYER_KEY VERIFY_WALLET_A_KEY VERIFY_WALLET_B_KEY; do
  K=${!V}; A=$(cast wallet address --private-key "$K"); B=$(cast balance "$A" --rpc-url "$RPC")
  # Recipient may be a contract (Safe) or EIP-7702-delegated account: estimate, never assume 21000.
  if [ "$(python3 -c "print(int($B > 0))")" = 1 ]; then
    G=$(cast estimate "$FINAL_OWNER" --value 1 --from "$A" --rpc-url "$RPC"); G=$((G * 12 / 10))
  else G=21000; fi
  AMT=$(python3 -c "print(max(0, $B - $G * $FEE))")
  echo "${V%_KEY} $A balance $(cast from-wei "$B") -> sweep $(cast from-wei "$AMT") HYPE to $FINAL_OWNER (gas limit $G)"
  if [ "$BROADCAST" = true ] && [ "$(python3 -c "print(int($AMT > 0))")" = 1 ]; then
    ST=$(cast send "$FINAL_OWNER" --value "$AMT" --gas-limit "$G" --gas-price "$FEE" --private-key "$K" --rpc-url "$RPC" --json | python3 -c 'import json,sys; r=json.load(sys.stdin); print(r["status"], r["transactionHash"])')
    if [ "${ST%% *}" = "0x1" ]; then echo "  swept: tx ${ST#* }"; else echo "  FAILED: tx ${ST#* } status ${ST%% *}"; FAILED=1; fi
  fi
done
exit $FAILED
