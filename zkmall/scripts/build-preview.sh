#!/usr/bin/env bash
# Static, frontend-only design preview (out/). Removes server API routes from the build so no
# relay endpoint, key or RPC is shipped. Safe for public hosting. Not for transactions.
set -euo pipefail
cd "$(dirname "$0")/.."
export NEXT_PUBLIC_PREVIEW_MODE=true NEXT_PUBLIC_CHAIN_ID=99801 NEXT_PUBLIC_CHAIN_NAME="Elysium Testnet" NEXT_PUBLIC_RPC_URL= NEXT_PUBLIC_ENABLE_ANVIL_TEST_WALLETS=false
TMP=$(mktemp -d); mv app/api "$TMP/api"; trap 'mv "$TMP/api" app/api' EXIT
[ -f .env.local ] && mv .env.local "$TMP/env" && trap 'mv "$TMP/api" app/api; mv "$TMP/env" .env.local' EXIT
npx next build
