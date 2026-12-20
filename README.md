# Guarded Markets: oracle-guarded prediction markets on Stellar

> **Testnet only. Unaudited. Do not use with real funds.**

**Live app:** https://guarded-markets.vercel.app (Stellar testnet)
**Repository:** https://github.com/Ivylegend/guarded-markets

Binary price markets on Soroban: *"Will XLM be at or above $0.119 at time T?"* You buy YES or NO with
a stablecoin, can sell back any time before expiry, and after expiry anyone can settle the market.

What's different is how a market **resolves**. The contract doesn't trust a single feed. An on-chain
**oracle guard** reads Reflector **and** RedStone, rejects the read if any price is stale, missing,
from before expiry, or if the sources disagree by more than a set spread, and otherwise settles on
the **median**. If the guard never passes, the market switches to a refund mode after a timeout, so funds
are never locked.

**Who it's for:** Stellar users who want simple price exposure markets (hedging, speculation) that
Stellar doesn't have today, and builders who need a reusable "safe price" primitive. The guard
contract is stateless, and any Soroban contract can call it.

## Live on testnet

| Contract | ID |
|----------|----|
| Market | [`CDHJCWD7NT3AH4S4C7KJMTAFGRE7WMFCKWMNRFCJJP5VENPW7XW6XWP7`](https://stellar.expert/explorer/testnet/contract/CDHJCWD7NT3AH4S4C7KJMTAFGRE7WMFCKWMNRFCJJP5VENPW7XW6XWP7) |
| Oracle guard | [`CCCXKTS5YYIQTQOOBCPJKMBFCXRW6URL734MIWOC2RELISRQNYF3W3UN`](https://stellar.expert/explorer/testnet/contract/CCCXKTS5YYIQTQOOBCPJKMBFCXRW6URL734MIWOC2RELISRQNYF3W3UN) |
| tUSD test stablecoin | [`CC7QMRSCARD37QH3SBKGDQJ7YE3APFFOTTNCOPDAENSRRDCTCAZRXFLO`](https://stellar.expert/explorer/testnet/contract/CC7QMRSCARD37QH3SBKGDQJ7YE3APFFOTTNCOPDAENSRRDCTCAZRXFLO) |
| Reflector (external, CEX/DEX feed) | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` |
| RedStone (external, adapter) | `CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3` |

Current deployment (v2): 9 markets on XLM, BTC, ETH and USDC, all expiring at **midnight on New
Year's Eve (UTC+1)**, seeded with trades from three trader accounts.

### Sample transactions

**Current deployment (v2):** these created the markets you see in the app.

| Action | Tx |
|--------|----|
| Initialise market contract (admin, guard, pause flag) | [`065acf1a…`](https://stellar.expert/explorer/testnet/tx/065acf1a562e9c6b79843c84084a729d6fdf12a82156ef90efaad444172f7462) |
| Create market #0 (first of 9, 1,000 tUSD liquidity) | [`4fab458b…`](https://stellar.expert/explorer/testnet/tx/4fab458b73b36324d8e53d58392ea3e0592c77d5ebfd3b80045a5393fa385001) |
| Create market #8 (last of 9) | [`ba9cb7dd…`](https://stellar.expert/explorer/testnet/tx/ba9cb7dd5b0a900c25399d759ed0c5c55a6024a9a1fec63ddae1b5e219004b29) |
| Seed trade: buy, moving the odds off 50% | [`aba20aa2…`](https://stellar.expert/explorer/testnet/tx/aba20aa27d06f8330aeaca3a61a7014370301f7f6f3ef5f75f4be16616cb2ed6) |

v2 markets close at midnight on New Year's Eve, so resolve and claim can't happen on them before then.
The full lifecycle, including a guard rejection and a successful resolve, ran on v1:

**v1 deployment:** these are from the v1 deployment (market `CAY2KFSZ…34PR`, guard `CBE2MQ7I…4N3V`, tUSD `CB4SCEG3…32K5`),
which ran the full lifecycle on testnet. v2 adds the per-market guard snapshot and two-step admin transfer.

| Action | Tx |
|--------|----|
| Create market #0 (XLM, 15 min) | [`1de507d9…`](https://stellar.expert/explorer/testnet/tx/1de507d965d8181e6eb4b14b166cbea5837ee711e6aa1d2b132389984697ca67) |
| Create market #2 (BTC, 1 week) | [`608ca0e1…`](https://stellar.expert/explorer/testnet/tx/608ca0e1581da0ae31143ee8c7c4c1794fc7f159d5725af848e8b693e709e99b) |
| Faucet 1,000 tUSD | [`c3315dc6…`](https://stellar.expert/explorer/testnet/tx/c3315dc6091ea23060087a2a7cf30bdfb65c11511787821d5e9e4db3f7285a84) |
| Buy YES (100 tUSD → 181.6 YES) | [`3e05ce31…`](https://stellar.expert/explorer/testnet/tx/3e05ce31c8fb4bc45d4584dafddd3d730fba80802bbc66f862eb96edd5c8dfe4) |
| Buy NO (30 tUSD → 69.5 NO) | [`cf0df598…`](https://stellar.expert/explorer/testnet/tx/cf0df598d060ecd9f25d134599889c4811ae6c250a1cd388ae667edc78b855ac) |
| Sell YES (36.6 YES → 19.8 tUSD) | [`57a420bc…`](https://stellar.expert/explorer/testnet/tx/57a420bc1ab17cfaaab46ab35a541a753a9bdf88a5906273d5a4da9d7a161bf9) |
| Resolve #0, **guard rejected** (`TooEarly`: prices predate expiry), market stays open | [`f6793808…`](https://stellar.expert/explorer/testnet/tx/f6793808dc04c8df772834e252a6296cbf03c38556e69e0b9288992563ff9949) |
| Resolve #0, **guard passed**: median $0.117346 < strike $0.119 → NO | [`faec588b…`](https://stellar.expert/explorer/testnet/tx/faec588b5fae618e389c4524759554d00b06a5edd8715296508ec2440e767b54) |
| Claim #0 (69.49 NO → 69.49 tUSD) | [`cc0c78ba…`](https://stellar.expert/explorer/testnet/tx/cc0c78baabbc2731eea545c0dbd98cf94970e9aaafc7ddec21ac2810a037c38c) |
| LP withdraw #0 (540.71 tUSD incl. 1.5 fees); market `locked` → 0 | [`f4f44899…`](https://stellar.expert/explorer/testnet/tx/f4f44899ad6bf8729688967e0a0ba15cbec3cb604c764348d6cd26d526df48d8) |

## How to run

Prerequisites: Node 20+, and (for contracts) Rust + `stellar` CLI (`brew install rustup stellar-cli`, then
`rustup default stable && rustup target add wasm32v1-none`).

**Start the app (one command, uses the live testnet deployment above):**

```bash
npm run dev
```

Open http://localhost:3000, connect a testnet wallet (Varial/Freighter, xBull, MetaMask, …; set it
to **Testnet** and fund it via friendbot), click **Get test dollars**, and trade.

To work on it from a fresh clone:

```bash
git clone https://github.com/Ivylegend/guarded-markets.git
cd guarded-markets
npm run dev
```

**Run the contract tests:**

```bash
cargo test
```

**Deploy your own copy + seed demo markets (one command):**

```bash
./scripts/deploy.sh
```

It builds the WASM files, deploys the guard, tUSD, and market contracts, then runs `scripts/seed.sh`. That script creates
9 New Year's Eve markets on XLM, BTC, ETH and USDC (the assets both oracles serve on testnet) and places trades from three
trader keys so the odds aren't a flat 50%. It writes `deployments/testnet.json` and `web/.env.local`. Resolve a market after expiry with `./scripts/resolve.sh <id>`, or with the button in the UI.

## Admin

The admin is whoever deployed (the `pm-admin` key in the `stellar` CLI keystore). Admin powers are
creating markets, the pause switch, choosing the guard for **new** markets, and transferring admin. Admin
**cannot** move user funds, block claims or refunds, or change how an existing market settles (each market
keeps the guard it was created with).

**Use the admin UI with your own wallet** at http://localhost:3000/admin:

```bash
./scripts/transfer-admin.sh <YOUR_G_ADDRESS>
```

That proposes your wallet as admin and mints it 20,000 tUSD for market liquidity. Then open `/admin` with that
wallet and click **Accept admin role**. From there you can create markets (asset, strike, expiry, liquidity,
fee, max oracle age, max spread, refund delay, with a live guarded price preview), pause or resume trading,
withdraw LP + fees from settled markets, and hand admin on to another address.

**From the CLI** (as the current admin key):

```bash
stellar contract invoke --id <MARKET> --source pm-admin --network testnet -- set_paused --paused true
./scripts/seed.sh            # add the New Year's Eve market set again
./scripts/resolve.sh <id>    # anyone can resolve after expiry
```

## Environment variables

See [`.env.example`](.env.example) (deploy script overrides) and [`web/.env.example`](web/.env.example)
(frontend: RPC URL, passphrase, contract IDs, and a read-only account used as the source of simulations).
None of them are secrets. Deploy keys live in the `stellar` CLI keystore, not in the repo.

## The app

The web app is built to make a first prediction feel easy, in the style of Polymarket.

- **Home page hero:** a live countdown to midnight on New Year's Eve, when every market settles. Running totals
  (volume traded, open markets, cash in play) count up on load. Beside them is the most-traded market, with a
  24-hour price chart from Reflector, its strike as a dashed line, and Yes/No buttons.
- **Market grid:** category chips (Bitcoin, Ethereum, Stellar, Stablecoins), search, and sorting by trending,
  closest calls, long shots or newest. Each card has a chance gauge and Yes/No prices in cents.
- **Quick trade:** Yes or No on any card opens a trade sheet without leaving the page. It has preset amounts, a
  live on-chain quote, what you'd win, and 1% slippage protection.
- **Live oracle prices:** BTC, ETH, XLM and USDC read on-chain from both oracles, with whether they agree or
  which one is behind. The price flashes when it changes.
- **Market page:** a large chance figure, the 24-hour chart with strike, spot price, your position and its value
  at current odds, an oracle-guard panel ("would the guard settle this now?"), and settle/refund/claim actions.
- **Light and dark mode:** follows your system setting by default; the toggle is in the header.
- **Loading and caching:** every section has a shimmer placeholder while it loads. Data is fetched with SWR,
  which de-duplicates requests and refreshes in the background, and is cached in `localStorage`, so a repeat
  visit renders immediately. After any transaction, the affected market, position and balance refresh on their own.
- **Transactions:** every transaction shows a toast with a link to its hash on Stellar Expert.

The admin page (`/admin`) is not linked from the header; open it by URL. See [Admin](#admin).

## Architecture

```
contracts/
  common/        shared types + guard client
  oracle-guard/  stateless: N oracle reads → reject stale/missing/early/divergent → median
  market/        complete-set CPMM markets; resolve via guard; claim / refund / LP withdraw
  test-token/    SEP-41 "tUSD" with a rate-limited public faucet (demo collateral)
  mocks/         mock Reflector + RedStone for tests
web/             Next.js 16 + Tailwind 4 + Stellar Wallets Kit + SWR + next-themes; reads via RPC simulation
scripts/         deploy.sh (deploy + seed), resolve.sh
docs/            PLAN.md, ORACLES.md (verified oracle interfaces), DESIGN.md (mechanism + invariants)
```

* **Mechanism:** 1 tUSD mints 1 YES + 1 NO. A constant-product pool of YES/NO quotes prices. Because every
  share comes from a fully collateralised set, the market can always pay the winning side. Details and
  invariants: [docs/DESIGN.md](docs/DESIGN.md).
* **Oracles:** see [docs/ORACLES.md](docs/ORACLES.md) for exact functions, decimals, timestamps, and staleness rules,
  all checked against testnet.

## Tests

`cargo test` runs 47 tests:

* **Guard (21):** every rejection path has its own test: no sources, too many, Reflector `None`,
  RedStone error, nonexistent contract, wrong-interface contract, zero/negative/oversized price,
  stale (both oracles, including RedStone's millisecond timestamps), future timestamp, pre-expiry
  timestamp, divergence (with exact boundary), and one bad source among good ones. Plus median and
  normalisation (14/8/7-decimal feeds) and boundary passes.
* **Market (24):** guard snapshot (`set_guard` can't affect a live market), two-step admin transfer, lifecycle YES/NO (strike equality = YES), guard-rejection then retry, resolve-window
  close then refund path, guard contract failure, pause semantics (claims still work), auth (non-admin
  can't create), slippage, over-selling, expiry, overflow-as-error, AMM math round trip.
  **Solvency fuzz:** 40 seeds × 60 random buys/sells over 4 users with random fees and liquidity.
  After every operation it checks `Σyes + pool_yes == sets == Σno + pool_no`, `locked == sets + fees`,
  `token balance == locked`, and that `k` never decreases. It then settles (YES / NO / refund), pays
  everyone, and asserts the contract ends at exactly 0 (resolved) or ≤5 base units of dust (refund).
* **Token (2):** faucet cooldown, SEP-41 transfers, allowance, burn.

## Status: finished vs mocked vs not done

**Finished and working on testnet**
- Market creation, buy, and sell with slippage protection and fees, all deployed and exercised (tx hashes above)
- Oracle guard reading **real** Reflector and RedStone testnet feeds (median, staleness, divergence, post-expiry rule)
- Permissionless resolve that reports guard rejections without reverting; retry; refund after timeout
- Claim, refund claims, LP withdrawal; pause switch (trading only); events for every state change
- Frontend: home page with countdown hero, featured market chart, filterable market grid and quick-trade
  sheet; market page with 24h Reflector price chart, position, buy/sell, resolve/cancel/claim, and a live
  oracle panel with per-source status, median, spread, and "would the guard pass now?"; light/dark theme;
  SWR caching with loading placeholders; tx hashes with explorer links
- One-command deploy + seed script

**Mocked / substituted**
- **Collateral is `tUSD`**, our own SEP-41 test token with a public faucet, not Circle USDC. Testnet USDC needs a
  trustline and Circle's web faucet, which adds friction to a demo. The market accepts any SEP-41 token per market,
  so switching to USDC is a parameter change.
- Oracle mocks are used **only in unit tests**. Testnet runs against the real oracles.
- RedStone decimals (8) are not exposed by its contract. The value is hard-coded and was checked against Reflector.

**Not done**
- **Pyth and Chainlink**: on Stellar testnet both are pull-model verifiers that need signed off-chain payloads
  (Pyth also needs a Pro API key). The guard has two sources, not three. See docs/ORACLES.md.
- Settlement uses the first passing post-expiry price, **not** the exact price at expiry. A late resolve can
  drift. A keeper bot to resolve promptly is not included.
- Market creation is admin-only. There are no third-party LPs (the creator is the only LP).
- Markets can only use assets both oracles serve on testnet (XLM, BTC, ETH, USDC). Event markets (sports, elections) are out of scope: the guard is for prices.
- No indexer or backend. The price chart covers only the last 24 hours, read from Reflector's on-chain history
  (it keeps 24 hours). The odds have no history chart, since past pool states aren't stored anywhere.
- Wallet signing was tested via the `stellar` CLI, and the UI flows were built against the same calls. Browser
  wallet signing should be smoke-tested with each wallet before a demo.
- **No audit.**

## License

[MIT](LICENSE)
