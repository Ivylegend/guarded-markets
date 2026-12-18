# Oracles on Stellar testnet

Everything in this file was checked by calling the contracts on testnet with
`stellar contract invoke --send=no` (simulation) and `stellar contract info interface`
on **18 Dec 2026**. Nothing here is copied from docs without an on-chain check unless marked.

## Summary

| Oracle | Usable on testnet? | Model | Used by this project |
|--------|-------------------|-------|----------------------|
| Reflector (CEX/DEX feed) | **Yes** | push (on-chain storage) | **Yes** |
| RedStone (multi-feed adapter) | **Yes** | push (relayer writes) | **Yes** |
| Pyth (Pyth Pro / Lazer verifier) | Contract exists, but needs a signed payload per tx | pull | No |
| Chainlink (Data Streams verifier) | Contract listed, needs signed reports | pull | No |

So the guard runs with **two independent sources** for XLM/USD and BTC/USD. The guard is written
for N sources; with two, the median is their mean and the spread check compares them directly.

---

## 1. Reflector

- Contract (testnet, external CEX/DEX aggregate, base `USD`):
  `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`
- Assets: BTC, ETH, USDT, XRP, SOL, USDC, ADA, AVAX, DOT, MATIC, LINK, DAI, ATOM, **XLM**, UNI, EURC
- Other testnet Reflector feeds (not used):
  - Stellar DEX feed `CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP` (base = testnet USDC
    contract; does **not** list native XLM, so it cannot serve as a third XLM source)
  - FX feed `CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W` (EUR, GBP, …, XAU)

Interface (SEP-40, from `stellar contract info interface`):

```rust
pub enum Asset { Stellar(Address), Other(Symbol) }
pub struct PriceData { pub price: i128, pub timestamp: u64 }
fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
fn decimals(env: Env) -> u32;      // 14 on testnet
fn resolution(env: Env) -> u32;    // 300 (seconds)
fn last_timestamp(env: Env) -> u64;
```

| Field | Value |
|-------|-------|
| Function used | `lastprice(Asset::Other(symbol_short!("XLM")))` |
| Decimals | `decimals()` → **14** (read on-chain by the guard, not hard-coded) |
| Timestamp | `PriceData.timestamp`, **unix seconds**, aligned to the 300 s resolution |
| Update cadence | every 300 s |
| Staleness | `now - timestamp > max_age` → stale. `None` → missing |

Sample read: `lastprice(XLM)` → `{"price":"11877924606392","timestamp":1797567000}` = $0.118779.

## 2. RedStone

- Adapter (testnet, multi-feed): `CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3`
- Single-feed wrappers also exist (BTC `CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L`,
  ETH `CBCT7A5D5SBYUNXYD223N7ODZGENYJPEK32XNVWM3DJ4YFIWQGZUHWIM`); we call the adapter directly.
- Feeds confirmed readable: **XLM**, BTC, ETH.
- Source of IDs: `redstone-oracles-monorepo/packages/stellar-connector` (marked "example-testnet");
  verified live by reading them.

Interface:

```rust
pub struct PriceData { pub package_timestamp: u64, pub price: U256, pub write_timestamp: u64 }
fn read_price_data_for_feed(env: Env, feed_id: String) -> Result<PriceData, Error>;
fn read_price_data(env: Env, feed_ids: Vec<String>) -> Result<Vec<PriceData>, Error>;
fn read_timestamp(env: Env, feed_id: String) -> Result<u64, Error>;
```

| Field | Value |
|-------|-------|
| Function used | `read_price_data_for_feed(String::from_str("XLM"))` |
| Decimals | **8** — not exposed by the contract. Confirmed empirically: RedStone XLM `11853038` (= $0.11853) vs Reflector $0.11878 |
| Timestamp | `package_timestamp`, **unix milliseconds** (time the signed price package was produced). The guard divides by 1000. `write_timestamp` (when the relayer wrote it) is ignored. |
| Update cadence | relayer-driven; on 18 Dec the XLM feed was ~36 min old, BTC ~26 min. **max_age must be ≥ ~1 h for RedStone testnet** |
| Staleness | `now - package_timestamp/1000 > max_age` → stale. Contract error (e.g. feed not found) → missing. Price `U256` that does not fit `i128` → invalid |

## 3. Pyth (not used)

- Testnet: `CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52` (pyth-lazer-stellar verifier, per
  Pyth docs; not invoked).
- Pull model: each transaction must carry a signed Lazer update obtained off-chain via WebSocket/REST
  with a **Pyth Pro API key**. There is no stored price to read. Pyth Core is not on Stellar.
- Why not used: needs an API key + an off-chain relayer component; out of scope.

## 4. Chainlink (not used)

- Testnet Data Streams verifier: `CA7GVHWH4GRHE6GI7MHEKQZAOYO4GE7KRGSU3EOS3HYJRVLX3XEA4ONQ` (per
  Chainlink docs; not invoked).
- Pull model (signed reports fetched off-chain, verified on-chain). No push Data Feeds found on
  Stellar. Function signatures not published in docs we could read.
- Why not used: same reason as Pyth, plus no confirmed interface.

## How the guard normalises

All prices are converted to **14 decimals** (`PRICE_DECIMALS = 14`):

- Reflector: `price * 10^(14 - decimals())` (or divide if decimals > 14)
- RedStone: `price * 10^(14 - 8)`

All timestamps are converted to **unix seconds**.
