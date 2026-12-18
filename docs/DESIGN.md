# Design

## Contracts

```
contracts/
  common/        shared types + GuardInterface client (rlib, no exports)
  oracle-guard/  stateless guard contract: reads N oracles, rejects stale/divergent, returns median
  market/        all markets in one contract (map by id): create, buy, sell, resolve, claim, refund
  test-token/    SEP-41 token with a rate-limited public faucet (testnet demo collateral only)
```

The market contract calls the guard contract cross-contract. The guard has no storage, so the
frontend can simulate `guard.check(...)` and `guard.readings(...)` for free to show the oracle panel.

## Market mechanism: complete sets + constant-product pool (FPMM)

Options considered:

| Mechanism | Pros | Cons | Verdict |
|-----------|------|------|---------|
| Order book | exact prices | needs matching, keepers, much more code | no |
| LMSR | bounded LP loss | needs exp/ln in fixed point; hard to test exhaustively | no |
| Parimutuel pool | trivially solvent | no live price, no selling before expiry | no |
| **Complete sets + CPMM (Gnosis-style FPMM)** | always-on liquidity, sell before expiry, solvency is structural, integer math only | LP can lose to informed traders; single LP for scope | **yes** |

### Core idea

1 unit of collateral ⇄ 1 YES + 1 NO (a "complete set"). Exactly one side pays 1 unit at
settlement, so if every share in existence came from a minted set, the contract can always pay.

Per market state: pool reserves `y` (YES) and `n` (NO), `sets` (complete sets outstanding),
`fees` (collateral owed to the LP), and per-user `yes`/`no` balances.

**Create** (admin): deposit `L` collateral, mint `L` sets into the pool → `y = n = L`, price 0.5.

**Buy YES with `a` collateral**:
```
fee  = ceil(a * fee_bps / 10_000);  net = a - fee
y1 = y + net; n1 = n + net               // mint `net` sets into the pool
y2 = ceil(y * n / n1)                    // restore invariant k = y*n, rounded in pool's favour
out = y1 - y2                            // YES sent to user;  require out >= min_out
```
(Buying NO is symmetric.)

**Sell YES for exactly `r` collateral** (exact-output avoids a quadratic on-chain):
```
require r < n
s  = ceil(y * n / (n - r)) - y + r       // YES the user must put in; require s <= max_in
y' = y + s - r;  n' = n - r              // burn r sets out of the pool
fee = ceil(r * fee_bps / 10_000); user receives r - fee; fees += fee
```
The frontend solves the quadratic off-chain to quote "sell all my shares".

Implied probability shown in the UI: `P(YES) = n / (y + n)`.

### Solvency invariant (checked in tests after every operation)

```
user_yes_total + y == sets == user_no_total + n          (shares are fully backed)
token.balance(market_contract) >= Σ_markets (sets + fees)  (collateral covers the worst case)
y * n never decreases across trades                       (pool can't be drained by rounding)
```
At settlement the max liability is `sets` (all of one side), which equals locked collateral.

## Oracle guard

`check(sources, cfg) -> Result<GuardedPrice, GuardError>` where
`cfg = { max_age_secs, max_spread_bps, min_timestamp }`.

Rejection paths (each has its own error code and test):

| Error | Condition |
|-------|-----------|
| `NoSources` | empty source list |
| `TooManySources` | more than 5 sources |
| `SourceUnavailable` | oracle call fails, returns `None`/error, or contract missing |
| `InvalidPrice` | price ≤ 0 or doesn't fit i128 after normalisation |
| `StalePrice` | `now - ts > max_age_secs` for **any** source |
| `FutureTimestamp` | `ts > now + 60` |
| `TooEarly` | `ts < min_timestamp` (resolution must use prices observed at/after expiry) |
| `Divergence` | `(max - min) * 10_000 / median > max_spread_bps` |

It never drops a bad source silently: one bad source rejects the whole read. This is deliberate:
with only two sources, dropping one would leave a single unchecked price.

Median: sorted middle value; mean of the two middle values when N is even.

## Resolution

- `resolve(id)` is permissionless, allowed once `now >= expiry`.
- Calls `guard.check` with `min_timestamp = expiry`. On success: `outcome = YES if median >= strike
  else NO`, status → `Resolved`.
- On guard rejection the tx **succeeds** and emits `resolve_rejected(code)`, leaving the market
  `Open` (expired) so anyone can retry. (Reverting would hide the reason from the UI.)
- If still unresolved at `expiry + refund_delay`, anyone can call `cancel(id)` → status `Refunding`.

### Known limitation

Resolution uses the first fresh, post-expiry price that passes the guard — not the exact price at
`expiry`. If nobody calls `resolve` for a while, the settlement price drifts from the expiry price.
Reflector has historical `price(asset, ts)`, but RedStone's history API is not documented, so a
uniform "price at T" isn't available across both. A keeper (or the demo script) should call
`resolve` right after expiry.

## Claims and refunds

- `Resolved`: winners call `claim(id)` → 1 collateral per winning share. Losers get 0.
  The LP calls `withdraw_lp(id)` → pool's winning shares + accrued fees.
- `Refunding` (oracle never passed): every YES **and** NO share redeems ½ (floored), for users and
  the pool alike. Total payout `(Σyes + Σno)/2 = sets` → solvent by construction. This is the
  conditional-tokens "invalid outcome" payout vector [½, ½]. Traders who bought at 0.8 lose vs.
  their cost; tracking cost basis per user would break once selling is allowed, so we accept it.
- Claims, refunds and LP withdrawal work **even when paused**: funds are never locked by admin.

## Safety

- Admin (set at `init`): `create_market`, `set_paused`, `set_guard`, `propose_admin`.
  Admin transfer is two-step: `propose_admin(new)` by the admin, then `accept_admin()` signed by `new`.
- **Each market snapshots the guard address at creation.** `set_guard` only affects markets created
  afterwards, so the admin can't redirect settlement of a live market to a different guard.
- Pause blocks `create_market`, `buy`, `sell` only.
- `require_auth` on every user-funded call; amounts must be > 0; fee capped at 500 bps.
- All arithmetic uses `checked_*` and returns `Error::Overflow` instead of wrapping.
- Events for every state change: `market_created`, `trade` (buy/sell), `resolved`,
  `resolve_rejected`, `cancelled`, `claimed`, `lp_withdrawn`, `paused`.
- Collateral token is fixed per market at creation; transfers use the SEP-41 interface.

## Units

- Collateral and shares: token base units (test token: 7 decimals, like Stellar USDC).
- Prices: 14 decimals (`PRICE_DECIMALS`). Strike is given in the same 14-decimal format.
- Time: unix seconds from `env.ledger().timestamp()`.
