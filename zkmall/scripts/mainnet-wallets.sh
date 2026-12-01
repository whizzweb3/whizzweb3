#!/usr/bin/env bash
# Generate FRESH single-purpose mainnet hot wallets into .env.mainnet (chmod 600, gitignored).
# Prints addresses only — private keys are never echoed. Refuses to overwrite existing keys.
# Never reuses testnet or Anvil keys. Run JUST BEFORE an authorized deployment, in the session that
# will deploy (cloud containers are ephemeral: a key generated long in advance can be lost with its funds).
#
#   deployer   one-shot: deploys, enables tokens, starts the ownership transfer; leftover is swept after.
#   relayer    pays settlement gas; fund with the daily budget only; stored as a Vercel Sensitive env var.
#   verify A/B controlled-verification signer/recipient for the first mainnet transfer (small amounts).
# The OWNER is NOT generated here: it must be a wallet the project owner controls (Safe multisig on
# Elysium or the owner's own wallet), set as FINAL_OWNER. Its key never enters this environment.
set -euo pipefail
cd "$(dirname "$0")/.."
F=.env.mainnet
umask 077
touch "$F"; chmod 600 "$F"
for v in MAINNET_DEPLOYER_KEY RELAYER_PRIVATE_KEY VERIFY_WALLET_A_KEY VERIFY_WALLET_B_KEY; do
  if grep -q "^$v=" "$F"; then echo "$v already present in $F — refusing to overwrite"; continue; fi
  echo "$v=$(cast wallet new --json | python3 -c 'import json,sys; print(json.load(sys.stdin)[0]["private_key"])')" >> "$F"
done
TESTNET_ADDRS=$(grep -h "_ADDR=" .env.testnet 2>/dev/null | cut -d= -f2 | tr 'A-F' 'a-f' || true)
ANVIL="0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266 0x70997970c51812dc3a010c7d01b50e0d17dc79c8 0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc 0x90f79bf6eb2c4f870365e785982e1f101e93b906"
for v in MAINNET_DEPLOYER_KEY RELAYER_PRIVATE_KEY VERIFY_WALLET_A_KEY VERIFY_WALLET_B_KEY; do
  k=$(grep "^$v=" "$F" | cut -d= -f2)
  a=$(cast wallet address --private-key "$k")
  al=$(echo "$a" | tr 'A-F' 'a-f')
  for bad in $TESTNET_ADDRS $ANVIL; do [ "$al" = "$bad" ] && { echo "FATAL: $v reuses a testnet/dev key"; exit 1; }; done
  printf '%-22s %s\n' "${v%_KEY}" "$a"
done
echo "Keys written to $F (mode $(stat -c %a "$F")). Back up nothing to git; delete the file after deployment and sweep."
