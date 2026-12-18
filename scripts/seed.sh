#!/usr/bin/env bash
# Seed New Year's Eve price markets on the deployed testnet contracts and place trades from three
# trader accounts so the odds reflect a plausible view rather than a flat 50%.
#
#   ./scripts/seed.sh                       # IDs read from deployments/testnet.json
#   EXPIRY=1798758000 LIQ_TUSD=1000 ./scripts/seed.sh
#
# Only assets served by BOTH Reflector and RedStone on testnet can be used: XLM, BTC, ETH, USDC.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/opt/rustup/bin:$HOME/.cargo/bin:$PATH"

NETWORK=testnet
IDENTITY="${IDENTITY:-pm-admin}"
DEP=deployments/testnet.json
GUARD="${GUARD:-$(node -p "require('./$DEP').guard")}"
TOKEN="${TOKEN:-$(node -p "require('./$DEP').token")}"
MARKET="${MARKET:-$(node -p "require('./$DEP').market")}"
REFLECTOR="${REFLECTOR:-$(node -p "require('./$DEP').reflector")}"
REDSTONE="${REDSTONE:-$(node -p "require('./$DEP').redstone")}"
# Midnight New Year's Eve in UTC+1 (= 2026-12-31 23:00:00 UTC)
EXPIRY="${EXPIRY:-$(node -e 'console.log(Date.UTC(2026,11,31,23,0,0)/1000)')}"
LIQ_TUSD="${LIQ_TUSD:-1000}"
MAX_AGE="${MAX_AGE:-3600}"            # RedStone testnet updates up to ~55 min apart
MAX_SPREAD_BPS="${MAX_SPREAD_BPS:-150}"
REFUND_DELAY="${REFUND_DELAY:-86400}"
FEE_BPS="${FEE_BPS:-100}"
UNIT=10000000

log() { printf '\033[1;34m▶ %s\033[0m\n' "$*" >&2; }
sc() { stellar "$@" 2> >(grep -v -e dotenv -e '^\s*+' -e 'Add it to' -e '^$' -e 'Simulating' -e 'Signing' -e 'Sending' >&2); }
inv() { local id=$1 src=$2; shift 2; sc contract invoke --id "$id" --source "$src" --network $NETWORK "$@"; }

LIQ=$((LIQ_TUSD * UNIT))
log "Expiry $(node -e "console.log(new Date($EXPIRY*1000).toISOString())"), liquidity $LIQ_TUSD tUSD per market"

TRADERS=(pm-trader pm-trader2 pm-trader3)
for t in "${TRADERS[@]}"; do
  stellar keys address "$t" >/dev/null 2>&1 || sc keys generate "$t" --network $NETWORK --fund
done

# market spec:  ASSET | STRIKE_USD | TARGET_P_YES | QUESTION
SPECS=$(cat <<'EOF'
BTC|45000|0.47|Will Bitcoin close 2026 at or above $45,000?
BTC|40000|0.88|Will Bitcoin hold $40,000 into the New Year?
BTC|50000|0.12|Will Bitcoin be back at $50,000 or higher when 2026 ends?
ETH|1500|0.30|Will Ethereum finish 2026 at or above $1,500?
ETH|1300|0.85|Will Ethereum be at or above $1,300 at year end?
XLM|0.12|0.40|Will XLM ring in 2027 at or above $0.12?
XLM|0.10|0.92|Will XLM be at or above $0.10 at midnight on New Year's Eve?
XLM|0.15|0.06|Will XLM rally to $0.15 or higher for the New Year's Eve close?
USDC|0.995|0.97|Will USDC hold its peg (at or above $0.995) into 2027?
EOF
)
N=$(echo "$SPECS" | wc -l | tr -d ' ')

log "Minting tUSD: admin + traders"
inv "$TOKEN" "$IDENTITY" -- mint --to "$(stellar keys address "$IDENTITY")" --amount $(( (N * LIQ_TUSD + 1000) * UNIT )) >/dev/null
for t in "${TRADERS[@]}"; do
  inv "$TOKEN" "$IDENTITY" -- mint --to "$(stellar keys address "$t")" --amount $((50000 * UNIT)) >/dev/null
done

while IFS='|' read -r ASSET STRIKE P Q <&3; do
  STRIKE14=$(node -e "const [w,f='']='$STRIKE'.split('.');console.log((BigInt(w)*10n**14n+BigInt((f+'0'.repeat(14)).slice(0,14))).toString())")
  SOURCES="[{\"Reflector\":[\"$REFLECTOR\",\"$ASSET\"]},{\"RedStone\":[\"$REDSTONE\",\"$ASSET\"]}]"
  QJSON=$(node -e 'console.log(JSON.stringify(process.argv[1]))' "$Q")
  PARAMS="{\"question\":$QJSON,\"sources\":$SOURCES,\"strike\":\"$STRIKE14\",\"expiry\":$EXPIRY,\"collateral\":\"$TOKEN\",\"fee_bps\":$FEE_BPS,\"max_age_secs\":$MAX_AGE,\"max_spread_bps\":$MAX_SPREAD_BPS,\"refund_delay\":$REFUND_DELAY,\"liquidity\":\"$LIQ\"}"
  ID=$(inv "$MARKET" "$IDENTITY" -- create_market --params "$PARAMS" | tail -1)
  log "#$ID $Q"

  # CPMM: buying side S with net a moves P(S) to r^2/(r^2+1), r=(L+a)/L  =>  a = L(r-1)
  read -r SIDE_YES BIG SMALL CONTRA < <(node -e "
    const p=$P, L=$LIQ, fee=$FEE_BPS/10000;
    const yes = p>=0.5, q = yes?p:1-p;
    const r = Math.sqrt(q/(1-q)), a = L*(r-1)/(1-fee);
    console.log(yes, Math.round(a*0.7), Math.round(a*0.3), Math.round(L*0.03));")
  OTHER=$([ "$SIDE_YES" = true ] && echo false || echo true)
  [ "$BIG" -gt 0 ] && inv "$MARKET" pm-trader -- buy --user pm-trader --id "$ID" --yes "$SIDE_YES" --amount "$BIG" --min_out 0 >/dev/null
  inv "$MARKET" pm-trader3 -- buy --user pm-trader3 --id "$ID" --yes "$OTHER" --amount "$CONTRA" --min_out 0 >/dev/null
  [ "$SMALL" -gt 0 ] && inv "$MARKET" pm-trader2 -- buy --user pm-trader2 --id "$ID" --yes "$SIDE_YES" --amount "$SMALL" --min_out 0 >/dev/null
done 3<<<"$SPECS"
log "Seeded $N markets"
