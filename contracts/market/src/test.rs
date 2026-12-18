#![cfg(test)]
extern crate std;

use super::*;
use oracle_guard::OracleGuard;
use pm_mocks::{MockRedStone, MockRedStoneClient, MockReflector, MockReflectorClient};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env, IntoVal, String, U256,
};
use std::vec::Vec as StdVec;

const NOW: u64 = 1_800_000_000;
const E14: i128 = 100_000_000_000_000;
const UNIT: i128 = 10_000_000; // 7-decimal collateral
const HOUR: u64 = 3600;

struct T<'a> {
    env: Env,
    admin: Address,
    pm: PredictionMarketClient<'a>,
    token: TokenClient<'a>,
    sac: StellarAssetClient<'a>,
    refl: MockReflectorClient<'a>,
    rs: MockRedStoneClient<'a>,
}

fn setup<'a>() -> T<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = NOW);
    let admin = Address::generate(&env);
    let guard = env.register(OracleGuard, ());
    let pm = PredictionMarketClient::new(&env, &env.register(PredictionMarket, ()));
    pm.init(&admin, &guard);
    let sac_addr = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let token = TokenClient::new(&env, &sac_addr);
    let sac = StellarAssetClient::new(&env, &sac_addr);
    sac.mint(&admin, &(1_000_000 * UNIT));
    let refl = MockReflectorClient::new(&env, &env.register(MockReflector, ()));
    let rs = MockRedStoneClient::new(&env, &env.register(MockRedStone, ()));
    T {
        env,
        admin,
        pm,
        token,
        sac,
        refl,
        rs,
    }
}

impl<'a> T<'a> {
    fn params(&self) -> MarketParams {
        MarketParams {
            question: String::from_str(&self.env, "XLM >= $0.12?"),
            sources: vec![
                &self.env,
                OracleSource::Reflector(self.refl.address.clone(), symbol_short!("XLM")),
                OracleSource::RedStone(self.rs.address.clone(), String::from_str(&self.env, "XLM")),
            ],
            strike: 12 * E14 / 100,
            expiry: NOW + HOUR,
            collateral: self.token.address.clone(),
            fee_bps: 100,
            max_age_secs: 600,
            max_spread_bps: 200,
            refund_delay: 24 * HOUR,
            liquidity: 1000 * UNIT,
        }
    }
    fn create(&self) -> u32 {
        self.pm.create_market(&self.params())
    }
    fn user(&self, funds: i128) -> Address {
        let u = Address::generate(&self.env);
        self.sac.mint(&u, &funds);
        u
    }
    fn warp(&self, t: u64) {
        self.env.ledger().with_mut(|l| l.timestamp = t);
    }
    /// set both oracles to `usd_e14` observed at `ts`
    fn prices(&self, usd_e14: i128, ts: u64) {
        self.refl.set_price(&symbol_short!("XLM"), &usd_e14, &ts);
        let e8 = (usd_e14 / 1_000_000) as u128;
        self.rs.set_feed(
            &String::from_str(&self.env, "XLM"),
            &U256::from_u128(&self.env, e8),
            &(ts * 1000),
        );
    }
    fn bal(&self, a: &Address) -> i128 {
        self.token.balance(a)
    }
    fn check_open_invariants(&self, id: u32, users: &[Address]) {
        let m = self.pm.get_market(&id);
        let (mut sy, mut sn) = (0i128, 0i128);
        for u in users {
            let p = self.pm.get_position(&id, u);
            sy += p.yes;
            sn += p.no;
        }
        assert_eq!(sy + m.pool_yes, m.sets, "YES supply != sets");
        assert_eq!(sn + m.pool_no, m.sets, "NO supply != sets");
        assert_eq!(m.locked, m.sets + m.fees, "locked != sets + fees");
        assert_eq!(
            self.bal(&self.pm.address),
            m.locked,
            "token balance != locked"
        );
        assert!(m.pool_yes > 0 && m.pool_no > 0);
    }
}

// ---------------- pure math ----------------

#[test]
fn math_buy_out_at_least_net_and_k_nondecreasing() {
    let (out, y, n) = buy_math(1000, 1000, 100).unwrap();
    assert!(out >= 100);
    assert!(y * n >= 1000 * 1000);
    // 1100 - ceil(1e6/1100)= 1100 - 910 = 190
    assert_eq!(out, 190);
}

#[test]
fn math_sell_inverse_of_buy_never_profits() {
    // buy then sell the same collateral back: must need >= the shares received
    for &(y, n, a) in &[
        (1000i128, 1000i128, 100i128),
        (5000, 300, 77),
        (1, 1, 1),
        (123_456, 987_654, 55_555),
    ] {
        let (out, y1, n1) = buy_math(y, n, a).unwrap();
        if a < n1 {
            let (s_in, y2, n2) = sell_math(y1, n1, a).unwrap();
            assert!(s_in >= out, "round trip profit y={y} n={n} a={a}");
            assert!(y2 * n2 >= y1 * n1);
        }
    }
}

#[test]
fn math_sell_rejects_draining_pool() {
    assert_eq!(
        sell_math(1000, 1000, 1000),
        Err(Error::InsufficientLiquidity)
    );
    assert_eq!(
        sell_math(1000, 1000, 2000),
        Err(Error::InsufficientLiquidity)
    );
}

#[test]
fn math_overflow_is_an_error_not_a_wrap() {
    assert_eq!(
        buy_math(i128::MAX / 2, i128::MAX / 2, 1),
        Err(Error::Overflow)
    );
    assert_eq!(fee_of(i128::MAX, 100), Err(Error::Overflow));
}

#[test]
fn fee_rounds_up() {
    assert_eq!(fee_of(1, 100).unwrap(), 1);
    assert_eq!(fee_of(10_000, 100).unwrap(), 100);
    assert_eq!(fee_of(10_001, 100).unwrap(), 101);
    assert_eq!(fee_of(10_000, 0).unwrap(), 0);
}

// ---------------- creation & admin ----------------

#[test]
fn create_market_moves_liquidity_and_sets_pool() {
    let t = setup();
    let id = t.create();
    assert_eq!(id, 0);
    assert_eq!(t.pm.market_count(), 1);
    let m = t.pm.get_market(&id);
    assert_eq!(
        (m.pool_yes, m.pool_no, m.sets, m.locked),
        (1000 * UNIT, 1000 * UNIT, 1000 * UNIT, 1000 * UNIT)
    );
    assert_eq!(t.bal(&t.pm.address), 1000 * UNIT);
    assert_eq!(m.creator, t.admin);
    assert_eq!(t.create(), 1);
}

#[test]
fn create_market_validates_params() {
    let t = setup();
    let bad: StdVec<fn(&mut MarketParams)> = std::vec![
        |p| p.expiry = NOW,
        |p| p.strike = 0,
        |p| p.fee_bps = 501,
        |p| p.max_age_secs = 0,
        |p| p.max_spread_bps = 10_001,
        |p| p.refund_delay = 59,
    ];
    for f in bad {
        let mut p = t.params();
        f(&mut p);
        assert_eq!(t.pm.try_create_market(&p), Err(Ok(Error::InvalidParams)));
    }
    let mut p = t.params();
    p.sources = soroban_sdk::Vec::new(&t.env);
    assert_eq!(t.pm.try_create_market(&p), Err(Ok(Error::InvalidParams)));
    let mut p = t.params();
    p.liquidity = 0;
    assert_eq!(t.pm.try_create_market(&p), Err(Ok(Error::InvalidAmount)));
}

#[test]
fn create_market_requires_admin_auth() {
    let t = setup();
    let p = t.params();
    t.create();
    // the recorded auth for the last create must be the admin's
    let auths = t.env.auths();
    assert!(auths.iter().any(|(a, _)| *a == t.admin));

    // a fresh env without mock_all_auths: non-admin signature is rejected
    let env = &t.env;
    env.set_auths(&[]);
    let mallory = Address::generate(env);
    let r =
        t.pm.mock_auths(&[MockAuth {
            address: &mallory,
            invoke: &MockAuthInvoke {
                contract: &t.pm.address,
                fn_name: "create_market",
                args: (p.clone(),).into_val(env),
                sub_invokes: &[],
            },
        }])
        .try_create_market(&p);
    assert!(r.is_err());
}

#[test]
fn init_twice_fails() {
    let t = setup();
    assert_eq!(
        t.pm.try_init(&t.admin, &t.admin),
        Err(Ok(Error::AlreadyInitialized))
    );
}

// ---------------- trading ----------------

#[test]
fn buy_moves_price_and_records_position() {
    let t = setup();
    let id = t.create();
    let u = t.user(100 * UNIT);
    let q = t.pm.quote_buy(&id, &true, &(100 * UNIT));
    let out = t.pm.buy(&u, &id, &true, &(100 * UNIT), &q);
    assert_eq!(out, q);
    assert!(out > 99 * UNIT); // at least net amount
    let m = t.pm.get_market(&id);
    assert!(m.pool_no > m.pool_yes, "YES got more expensive");
    assert_eq!(m.fees, UNIT); // 1%
    assert_eq!(t.pm.get_position(&id, &u).yes, out);
    assert_eq!(t.bal(&u), 0);
    t.check_open_invariants(id, &[u]);
}

#[test]
fn buy_slippage_and_bad_amounts() {
    let t = setup();
    let id = t.create();
    let u = t.user(100 * UNIT);
    let q = t.pm.quote_buy(&id, &false, &(10 * UNIT));
    assert_eq!(
        t.pm.try_buy(&u, &id, &false, &(10 * UNIT), &(q + 1)),
        Err(Ok(Error::Slippage))
    );
    assert_eq!(
        t.pm.try_buy(&u, &id, &false, &0, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        t.pm.try_buy(&u, &id, &false, &-5, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        t.pm.try_buy(&u, &99, &false, &10, &0),
        Err(Ok(Error::MarketNotFound))
    );
}

#[test]
fn sell_returns_collateral_minus_fee() {
    let t = setup();
    let id = t.create();
    let u = t.user(100 * UNIT);
    let shares = t.pm.buy(&u, &id, &true, &(100 * UNIT), &0);
    let r = 50 * UNIT;
    let need = t.pm.quote_sell(&id, &true, &r);
    assert_eq!(
        t.pm.try_sell(&u, &id, &true, &r, &(need - 1)),
        Err(Ok(Error::Slippage))
    );
    let paid = t.pm.sell(&u, &id, &true, &r, &need);
    assert_eq!(paid, need);
    assert_eq!(t.bal(&u), r - fee_of(r, 100).unwrap());
    assert_eq!(t.pm.get_position(&id, &u).yes, shares - need);
    t.check_open_invariants(id, &[u]);
}

#[test]
fn sell_more_than_owned_fails() {
    let t = setup();
    let id = t.create();
    let u = t.user(10 * UNIT);
    t.pm.buy(&u, &id, &true, &(10 * UNIT), &0);
    assert_eq!(
        t.pm.try_sell(&u, &id, &true, &(20 * UNIT), &i128::MAX),
        Err(Ok(Error::InsufficientShares))
    );
    assert_eq!(
        t.pm.try_sell(&u, &id, &false, &UNIT, &i128::MAX),
        Err(Ok(Error::InsufficientShares))
    );
}

#[test]
fn no_trading_at_or_after_expiry() {
    let t = setup();
    let id = t.create();
    let u = t.user(10 * UNIT);
    t.pm.buy(&u, &id, &true, &UNIT, &0);
    t.warp(NOW + HOUR);
    assert_eq!(
        t.pm.try_buy(&u, &id, &true, &UNIT, &0),
        Err(Ok(Error::MarketExpired))
    );
    assert_eq!(
        t.pm.try_sell(&u, &id, &true, &1000, &i128::MAX),
        Err(Ok(Error::MarketExpired))
    );
}

#[test]
fn pause_blocks_trading_but_not_claims() {
    let t = setup();
    let id = t.create();
    let u = t.user(10 * UNIT);
    t.pm.buy(&u, &id, &true, &(10 * UNIT), &0);
    t.pm.set_paused(&true);
    assert!(t.pm.paused());
    assert_eq!(
        t.pm.try_buy(&u, &id, &true, &UNIT, &0),
        Err(Ok(Error::Paused))
    );
    assert_eq!(
        t.pm.try_sell(&u, &id, &true, &UNIT, &i128::MAX),
        Err(Ok(Error::Paused))
    );
    assert_eq!(t.pm.try_create_market(&t.params()), Err(Ok(Error::Paused)));
    // resolve + claim still work while paused
    t.warp(NOW + HOUR + 10);
    t.prices(13 * E14 / 100, NOW + HOUR + 5);
    assert_eq!(
        t.pm.resolve(&id),
        ResolveResult::Resolved(true, 13 * E14 / 100)
    );
    assert!(t.pm.claim(&u, &id) > 0);
    t.pm.set_paused(&false);
    assert!(!t.pm.paused());
}

// ---------------- resolution ----------------

fn lifecycle(yes_wins: bool) {
    let t = setup();
    let id = t.create();
    let alice = t.user(100 * UNIT);
    let bob = t.user(100 * UNIT);
    let a_sh = t.pm.buy(&alice, &id, &true, &(100 * UNIT), &0);
    let b_sh = t.pm.buy(&bob, &id, &false, &(100 * UNIT), &0);
    t.check_open_invariants(id, &[alice.clone(), bob.clone()]);

    assert_eq!(t.pm.try_resolve(&id), Err(Ok(Error::NotExpired)));
    assert_eq!(t.pm.try_claim(&alice, &id), Err(Ok(Error::NotSettled)));
    assert_eq!(t.pm.try_withdraw_lp(&id), Err(Ok(Error::NotSettled)));

    let expiry = NOW + HOUR;
    t.warp(expiry + 30);
    let px = if yes_wins {
        12 * E14 / 100
    } else {
        11 * E14 / 100
    }; // strike exactly = YES
    t.prices(px, expiry + 10);
    assert_eq!(t.pm.resolve(&id), ResolveResult::Resolved(yes_wins, px));
    assert_eq!(t.pm.try_resolve(&id), Err(Ok(Error::NotOpen)));
    let m = t.pm.get_market(&id);
    assert_eq!(m.status, Status::Resolved);

    let a = t.pm.claim(&alice, &id);
    let b = t.pm.claim(&bob, &id);
    if yes_wins {
        assert_eq!((a, b), (a_sh, 0));
    } else {
        assert_eq!((a, b), (0, b_sh));
    }
    assert_eq!(t.pm.try_claim(&alice, &id), Err(Ok(Error::NothingToClaim)));
    let lp = t.pm.withdraw_lp(&id);
    assert!(lp > 0);
    assert_eq!(t.pm.try_withdraw_lp(&id), Err(Ok(Error::AlreadyWithdrawn)));
    // everything paid out exactly
    assert_eq!(t.bal(&t.pm.address), 0);
    assert_eq!(t.pm.get_market(&id).locked, 0);
}

#[test]
fn lifecycle_yes_wins_at_strike() {
    lifecycle(true);
}

#[test]
fn lifecycle_no_wins() {
    lifecycle(false);
}

#[test]
fn guard_rejection_keeps_market_open_and_retry_works() {
    let t = setup();
    let id = t.create();
    let expiry = NOW + HOUR;
    t.warp(expiry + 30);

    // 1) price observed before expiry -> TooEarly (7)
    t.prices(13 * E14 / 100, expiry - 1);
    assert_eq!(t.pm.resolve(&id), ResolveResult::Rejected(7));
    assert_eq!(t.pm.get_market(&id).status, Status::Open);

    // 2) divergent sources -> Divergence (8)
    t.refl
        .set_price(&symbol_short!("XLM"), &(13 * E14 / 100), &(expiry + 5));
    t.rs.set_feed(
        &String::from_str(&t.env, "XLM"),
        &U256::from_u128(&t.env, 20_000_000),
        &((expiry + 5) * 1000),
    );
    assert_eq!(t.pm.resolve(&id), ResolveResult::Rejected(8));

    // 3) missing source -> SourceUnavailable (3)
    t.rs.clear_feed(&String::from_str(&t.env, "XLM"));
    assert_eq!(t.pm.resolve(&id), ResolveResult::Rejected(3));

    // 4) stale -> StalePrice (5)
    t.prices(13 * E14 / 100, expiry + 5);
    t.warp(expiry + 5 + 601);
    assert_eq!(t.pm.resolve(&id), ResolveResult::Rejected(5));
    assert_eq!(t.pm.get_market(&id).status, Status::Open);

    // retry with good data
    t.prices(13 * E14 / 100, expiry + 600);
    assert_eq!(
        t.pm.resolve(&id),
        ResolveResult::Resolved(true, 13 * E14 / 100)
    );
}

#[test]
fn resolve_window_closes_and_refund_path_opens() {
    let t = setup();
    let id = t.create();
    let alice = t.user(100 * UNIT);
    let bob = t.user(100 * UNIT);
    t.pm.buy(&alice, &id, &true, &(100 * UNIT), &0);
    t.pm.buy(&bob, &id, &false, &(30 * UNIT), &0);
    let expiry = NOW + HOUR;

    t.warp(expiry + 24 * HOUR - 1);
    assert_eq!(t.pm.try_cancel(&id), Err(Ok(Error::RefundWindowOpen)));
    t.warp(expiry + 24 * HOUR);
    t.prices(13 * E14 / 100, expiry + 24 * HOUR);
    assert_eq!(t.pm.try_resolve(&id), Err(Ok(Error::ResolveWindowClosed)));
    t.pm.cancel(&id);
    assert_eq!(t.pm.get_market(&id).status, Status::Refunding);
    assert_eq!(t.pm.try_cancel(&id), Err(Ok(Error::NotOpen)));

    let pa = t.pm.get_position(&id, &alice);
    let pb = t.pm.get_position(&id, &bob);
    assert_eq!(t.pm.claim(&alice, &id), (pa.yes + pa.no) / 2);
    assert_eq!(t.pm.claim(&bob, &id), (pb.yes + pb.no) / 2);
    t.pm.withdraw_lp(&id);
    // only rounding dust (< 1 unit per claimant) may remain
    let left = t.bal(&t.pm.address);
    assert!(left >= 0 && left <= 3, "dust {left}");
    assert_eq!(t.pm.get_market(&id).locked, left);
}

#[test]
fn guard_contract_failure_is_reported_not_panicked() {
    let t = setup();
    // markets created after set_guard use the new (broken) guard
    t.pm.set_guard(&t.refl.address);
    let id = t.create();
    assert_eq!(t.pm.get_market(&id).guard, t.refl.address);
    t.warp(NOW + HOUR + 1);
    assert_eq!(t.pm.resolve(&id), ResolveResult::Rejected(0));
    assert_eq!(t.pm.get_market(&id).status, Status::Open);
}

#[test]
fn set_guard_does_not_affect_existing_markets() {
    let t = setup();
    let original = t.pm.guard();
    let id = t.create();
    // admin swaps the global guard to a contract that is not a guard
    t.pm.set_guard(&t.refl.address);
    assert_eq!(t.pm.get_market(&id).guard, original);
    let expiry = NOW + HOUR;
    t.warp(expiry + 30);
    t.prices(13 * E14 / 100, expiry + 10);
    // still resolves through the guard it was created with
    assert_eq!(t.pm.resolve(&id), ResolveResult::Resolved(true, 13 * E14 / 100));
}

#[test]
fn admin_transfer_is_two_step() {
    let t = setup();
    let new_admin = Address::generate(&t.env);
    assert_eq!(t.pm.try_accept_admin(), Err(Ok(Error::NoPendingAdmin)));
    t.pm.propose_admin(&new_admin);
    assert_eq!(t.pm.pending_admin(), Some(new_admin.clone()));
    assert_eq!(t.pm.admin(), t.admin, "nothing changes before accept");
    t.pm.accept_admin();
    // accept must be authorised by the proposed address
    let auths = t.env.auths();
    assert!(auths.iter().any(|(a, _)| *a == new_admin));
    assert_eq!(t.pm.admin(), new_admin);
    assert_eq!(t.pm.pending_admin(), None);
    // new admin can create markets with their own collateral
    t.sac.mint(&new_admin, &(1000 * UNIT));
    let id = t.create();
    assert_eq!(t.pm.get_market(&id).creator, new_admin);
}

#[test]
fn accept_admin_rejects_other_signers() {
    let t = setup();
    let new_admin = Address::generate(&t.env);
    let mallory = Address::generate(&t.env);
    t.pm.propose_admin(&new_admin);
    t.env.set_auths(&[]);
    let r = t
        .pm
        .mock_auths(&[MockAuth {
            address: &mallory,
            invoke: &MockAuthInvoke {
                contract: &t.pm.address,
                fn_name: "accept_admin",
                args: ().into_val(&t.env),
                sub_invokes: &[],
            },
        }])
        .try_accept_admin();
    assert!(r.is_err());
}

// ---------------- solvency fuzz ----------------

struct Lcg(u64);
impl Lcg {
    fn next(&mut self) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        self.0 >> 33
    }
}

fn fuzz_run(seed: u64, outcome: u8) {
    let t = setup();
    t.env.cost_estimate().budget().reset_unlimited();
    let mut p = t.params();
    p.fee_bps = (seed % 300) as u32;
    p.liquidity = (1 + seed % 5000) as i128 * UNIT / 10;
    let id = t.pm.create_market(&p);
    let users: StdVec<Address> = (0..4).map(|_| t.user(10_000 * UNIT)).collect();
    let mut rng = Lcg(seed);
    let mut last_k = {
        let m = t.pm.get_market(&id);
        m.pool_yes * m.pool_no
    };
    for _ in 0..60 {
        let u = &users[(rng.next() % 4) as usize];
        let yes = rng.next() % 2 == 0;
        if rng.next() % 3 != 0 {
            let amt = 1 + (rng.next() % (500 * UNIT as u64)) as i128;
            let _ = t.pm.try_buy(u, &id, &yes, &amt, &0);
        } else {
            let pos = t.pm.get_position(&id, u);
            let bal = if yes { pos.yes } else { pos.no };
            if bal > 0 {
                let r = 1 + (rng.next() % (bal as u64)) as i128;
                if let Ok(Ok(need)) = t.pm.try_quote_sell(&id, &yes, &r) {
                    if need <= bal {
                        t.pm.sell(u, &id, &yes, &r, &need);
                    }
                }
            }
        }
        t.check_open_invariants(id, &users);
        let m = t.pm.get_market(&id);
        let k = m.pool_yes * m.pool_no;
        assert!(k >= last_k, "k decreased");
        last_k = k;
    }
    // settle
    let expiry = p.expiry;
    match outcome {
        0 | 1 => {
            t.warp(expiry + 1);
            let px = if outcome == 1 { p.strike } else { p.strike - 1 };
            t.prices(px - px % 1_000_000, expiry + 1); // representable in 8 decimals
            match t.pm.resolve(&id) {
                ResolveResult::Resolved(_, _) => {}
                r => panic!("unexpected {:?}", r),
            }
        }
        _ => {
            t.warp(expiry + p.refund_delay);
            t.pm.cancel(&id);
        }
    }
    for u in &users {
        let pos = t.pm.get_position(&id, u);
        if pos.yes != 0 || pos.no != 0 {
            t.pm.claim(u, &id);
        }
    }
    t.pm.withdraw_lp(&id);
    let m = t.pm.get_market(&id);
    let left = t.bal(&t.pm.address);
    assert_eq!(left, m.locked);
    assert!(left >= 0);
    if outcome < 2 {
        assert_eq!(left, 0, "resolved markets pay out exactly");
    } else {
        assert!(left <= 5, "refund dust too large: {left}");
    }
}

#[test]
fn fuzz_solvency_invariant() {
    for seed in 1..=40u64 {
        fuzz_run(seed * 7919, (seed % 3) as u8);
    }
}
