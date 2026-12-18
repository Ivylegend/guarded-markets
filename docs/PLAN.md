# Plan — Guarded Binary Price Markets on Soroban

Deadline: **29 Dec 2026, 21:00 UTC+1**. Feature freeze: **28 Dec 2026**. Today: 18 Dec 2026.

Rule: a small, correct, deployed market beats a big unfinished one. Each slice ends with
`cargo test` green, a testnet deploy, and a short "what actually works" note in this file.

## Schedule

| Day | Date | Slice | Exit criteria |
|----|------|-------|---------------|
| 1 | Thu 18 Dec | Research + docs + contracts v0 | ORACLES.md / DESIGN.md written from on-chain probes; guard + market + test token compile; unit tests for guard rejection paths and AMM math |
| 2 | Fri 19 Dec | Market lifecycle | create / buy / sell / resolve / claim / refund tested; solvency invariant fuzzed over random trade sequences |
| 3 | Sat 20 Dec | Testnet | `scripts/deploy.sh` deploys all three contracts + seeds a demo market in one command; resolve with real Reflector + RedStone readings on testnet |
| **4** | **Sun 21 Dec** | **HARD CHECKPOINT** | **Deployed contract can create, trade, and resolve using ≥1 real oracle. If not: cut frontend scope to a single page.** |
| 5 | Mon 22 Dec | Frontend v0 | Next.js market list + detail, read-only from RPC (simulation) |
| 6 | Tue 23 Dec | Wallet + trading | Stellar Wallets Kit connect, buy/sell/claim signed, tx hash + explorer links |
| 7 | Wed 24 Dec | Oracle panel | Live readings, median, spread, "guard would pass?" from `guard.check` simulation |
| 8 | Thu 25 Dec | Buffer | Holiday / slack |
| 9 | Fri 26 Dec | Hardening | Edge cases, events review, pause flow, error messages in UI |
| 10 | Sat 27 Dec | Demo data | Sample tx hashes for create/trade/resolve/claim recorded in README; short-expiry demo market |
| 11 | Sun 28 Dec | Freeze | README, AGENTS.md, finished-vs-mocked list, video script |
| 12 | Mon 29 Dec | Submit | Submit before 21:00 UTC+1. No new features. |

## Scope cuts (decided up front)

- Pyth and Chainlink: **out**. On Stellar testnet both are pull-model verifiers that need signed
  off-chain payloads (Pyth also needs a Pro API key). See ORACLES.md. The guard's source enum is
  extensible, so they can be added later without touching the market contract.
- No backend/indexer. The frontend reads contract state through RPC simulation. Market history
  beyond current state is not shown.
- Single LP per market (the creator). No external liquidity providers.
- Market creation is admin-only (avoids arbitrary/malicious oracle configs).

## Progress log

### Day 1 — 18 Dec (ahead of schedule: days 1–3 and part of 5–7 done)
- Oracles verified on testnet: Reflector CEX/DEX feed + RedStone adapter both serve XLM and BTC. Pyth/Chainlink are pull-only → out.
- Contracts: guard (21 tests), market (21 tests incl. 40-seed solvency fuzz), tUSD token (2 tests). `cargo test` green.
- Testnet: `scripts/deploy.sh` deployed all three + seeded 3 markets in one run. Buy YES / buy NO / sell executed with a separate trader account.
- Live guard rejection observed on testnet: resolve right after expiry → `TooEarly` (both oracles' last prices predate expiry); market stayed open.
- RedStone testnet XLM updates up to ~55 min apart → `max_age` = 3600 s; resolution can lag expiry by up to ~1 h.
- Frontend: list, detail, trade, settlement, live oracle panel working against testnet in the browser (reads + quotes verified; wallet signing not yet exercised from a browser wallet).
- Market #0 then resolved NO on testnet via the guarded Reflector+RedStone median ($0.117346 < $0.119); trader claimed, LP withdrew, market `locked` = 0.
- **Day-4 checkpoint (create + trade + resolve with ≥1 real oracle) met on day 1.**

### Next
- Smoke-test Varial/Freighter and MetaMask signing in the browser.
- Optional: keeper script that resolves markets right after expiry (reduces settlement-price drift).
