#!/usr/bin/env bash
# One command: build, deploy guard + tUSD + market to Stellar TESTNET, seed demo markets,
# and write deployments/testnet.json + web/.env.local.
#
#   ./scripts/deploy.sh                 # uses identity "pm-admin" (created + funded if missing)
#   IDENTITY=me ./scripts/deploy.sh
#   SEED_ONLY=1 ./scripts/deploy.sh     # reuse deployments/testnet.json, just add markets (see scripts/seed.sh)
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/opt/rustup/bin:$HOME/.cargo/bin:$PATH"

NETWORK=testnet
IDENTITY="${IDENTITY:-pm-admin}"
REFLECTOR="${REFLECTOR:-CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63}"
REDSTONE="${REDSTONE:-CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3}"
OUT=deployments/testnet.json

log() { printf '\033[1;34m▶ %s\033[0m\n' "$*" >&2; }
# stellar CLI prints a dotenv warning on stderr; keep stdout clean
sc() { stellar "$@" 2> >(grep -v -e dotenv -e '^\s*+' -e 'Add it to' -e '^$' >&2); }
inv() { local id=$1; shift; sc contract invoke --id "$id" --source "$IDENTITY" --network $NETWORK "$@"; }
view() { local id=$1; shift; sc contract invoke --id "$id" --source "$IDENTITY" --network $NETWORK --send=no "$@"; }

if ! stellar keys address "$IDENTITY" >/dev/null 2>&1; then
  log "Creating + funding testnet identity $IDENTITY"
  sc keys generate "$IDENTITY" --network $NETWORK --fund
fi
ADMIN=$(stellar keys address "$IDENTITY" 2>/dev/null)
log "Admin: $ADMIN"

if [[ "${SEED_ONLY:-}" != "1" ]]; then
  log "Building contracts"
  sc contract build >/dev/null
  W=target/wasm32v1-none/release
  log "Deploying oracle guard"
  GUARD=$(sc contract deploy --wasm $W/oracle_guard.wasm --source "$IDENTITY" --network $NETWORK --alias pm-guard)
  log "Deploying tUSD test token"
  TOKEN=$(sc contract deploy --wasm $W/test_token.wasm --source "$IDENTITY" --network $NETWORK --alias pm-tusd \
    -- --admin "$ADMIN" --name "Test USD" --symbol tUSD)
  log "Deploying market"
  MARKET=$(sc contract deploy --wasm $W/market.wasm --source "$IDENTITY" --network $NETWORK --alias pm-market)
  inv "$MARKET" -- init --admin "$ADMIN" --guard "$GUARD" >/dev/null
  mkdir -p deployments
  cat >$OUT <<EOF
{
  "network": "testnet",
  "admin": "$ADMIN",
  "guard": "$GUARD",
  "token": "$TOKEN",
  "market": "$MARKET",
  "reflector": "$REFLECTOR",
  "redstone": "$REDSTONE",
  "deployedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
EOF
else
  GUARD=$(node -p "require('./$OUT').guard"); TOKEN=$(node -p "require('./$OUT').token"); MARKET=$(node -p "require('./$OUT').market")
fi
log "guard=$GUARD token=$TOKEN market=$MARKET"

log "Seeding markets"
GUARD=$GUARD TOKEN=$TOKEN MARKET=$MARKET IDENTITY=$IDENTITY ./scripts/seed.sh

cat > web/.env.local <<EOF
NEXT_PUBLIC_NETWORK=testnet
NEXT_PUBLIC_RPC_URL=https://soroban-testnet.stellar.org
NEXT_PUBLIC_NETWORK_PASSPHRASE=Test SDF Network ; September 2015
NEXT_PUBLIC_MARKET_ID=$MARKET
NEXT_PUBLIC_GUARD_ID=$GUARD
NEXT_PUBLIC_TOKEN_ID=$TOKEN
NEXT_PUBLIC_READ_ACCOUNT=$ADMIN
NEXT_PUBLIC_REFLECTOR_ID=$REFLECTOR
NEXT_PUBLIC_REDSTONE_ID=$REDSTONE
EOF
log "Wrote $OUT and web/.env.local"
echo "MARKET=$MARKET GUARD=$GUARD TOKEN=$TOKEN"
