# AGENTS.md

Oracle-guarded binary prediction markets on Stellar Soroban. **Testnet only, unaudited.**
Read `docs/DESIGN.md` (mechanism, invariants) and `docs/ORACLES.md` (verified oracle interfaces)
before changing contracts. Do not invent oracle interfaces: verify them on testnet with
`stellar contract info interface --id <ID> --network testnet` and `stellar contract invoke --send=no`.

## Setup

```bash
brew install rustup stellar-cli
rustup default stable && rustup target add wasm32v1-none
```
(Homebrew's rustup is keg-only: `export PATH=/opt/homebrew/opt/rustup/bin:$PATH`.)

## Run

```bash
npm run dev            # start the web app against the live testnet deployment (http://localhost:3000)
cargo test             # all contract tests (guard, market incl. solvency fuzz, token)
./scripts/deploy.sh    # build + deploy guard/token/market to testnet, seed 9 NYE markets, write web/.env.local
./scripts/seed.sh      # add the New Year's Eve market set to the current deployment
./scripts/resolve.sh 0 # try to resolve market 0 (permissionless)
./scripts/transfer-admin.sh G... # nominate a wallet as admin (+20k tUSD); accept at /admin
npm run build          # production build of the frontend
```

## Layout

- `contracts/common`: shared types (`OracleSource`, `GuardConfig`, `GuardError`, …) and `GuardClient`
- `contracts/oracle-guard`: stateless guard (`check`, `readings`)
- `contracts/market`: markets (`create_market`, `buy`, `sell`, `resolve`, `cancel`, `claim`, `withdraw_lp`, `propose_admin`/`accept_admin`, views). Each market snapshots its guard.
- `contracts/test-token`: SEP-41 tUSD with `faucet`
- `contracts/mocks`: test-only mock Reflector/RedStone
- `web/`: Next.js 16 app router. **Next 16 differs from older versions.** Read `web/node_modules/next/dist/docs/` first.
  All data access is client-side RPC simulation in `web/lib/soroban.ts`.

## Rules

- Keep the solvency invariant tests green. Any change to AMM math needs a new fuzz pass.
- Every guard rejection path must have a test.
- Use `checked_*` arithmetic in contracts. Return errors, don't panic.
- No secrets in the repo. Keys live in the `stellar` CLI keystore.
