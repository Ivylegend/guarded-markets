#!/usr/bin/env bash
# Nominate a wallet (G... address) as market admin and give it 20k tUSD for market liquidity.
# The wallet then accepts on http://localhost:3000/admin ("Accept admin role").
#   ./scripts/transfer-admin.sh G...  [current_admin_identity]
set -euo pipefail
cd "$(dirname "$0")/.."
TO=${1:?usage: transfer-admin.sh <G-address> [identity]}; IDENTITY=${2:-pm-admin}
MARKET=$(node -p "require('./deployments/testnet.json').market"); TOKEN=$(node -p "require('./deployments/testnet.json').token")
q() { stellar contract invoke --source "$IDENTITY" --network testnet "$@" 2>&1 | grep -E '🔗|error' || true; }
echo "Proposing $TO as admin…";  q --id "$MARKET" -- propose_admin --new_admin "$TO"
echo "Minting 20,000 tUSD to $TO for liquidity…"; q --id "$TOKEN" -- mint --to "$TO" --amount 200000000000
echo "Done. Open http://localhost:3000/admin with that wallet and click 'Accept admin role'."
