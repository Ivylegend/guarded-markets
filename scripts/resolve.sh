#!/usr/bin/env bash
# Try to resolve a market on testnet (permissionless). Prints the guard verdict.
#   ./scripts/resolve.sh <market_id> [identity]
set -euo pipefail
cd "$(dirname "$0")/.."
ID=${1:?market id}; IDENTITY=${2:-pm-admin}
MARKET=$(node -p "require('./deployments/testnet.json').market")
stellar contract invoke --id "$MARKET" --source "$IDENTITY" --network testnet -- resolve --id "$ID" 2> >(grep -E '🔗|Event|error' >&2)
