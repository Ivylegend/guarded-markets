#![cfg(test)]
extern crate std;

use super::*;
use pm_common::GuardClient;
use pm_mocks::{MockRedStone, MockRedStoneClient, MockReflector, MockReflectorClient};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger},
    vec, Address, Env, String, U256,
};

const NOW: u64 = 1_800_000_000;
const E14: i128 = 100_000_000_000_000;

struct T<'a> {
    env: Env,
    guard: GuardClient<'a>,
    refl: MockReflectorClient<'a>,
    rs: MockRedStoneClient<'a>,
}

fn setup<'a>() -> T<'a> {
    let env = Env::default();
    env.ledger().with_mut(|l| l.timestamp = NOW);
    let guard = GuardClient::new(&env, &env.register(OracleGuard, ()));
    let refl = MockReflectorClient::new(&env, &env.register(MockReflector, ()));
    let rs = MockRedStoneClient::new(&env, &env.register(MockRedStone, ()));
    T {
        env,
        guard,
        refl,
        rs,
    }
}

fn cfg(max_age: u64, spread: u32, min_ts: u64) -> GuardConfig {
    GuardConfig {
        max_age_secs: max_age,
        max_spread_bps: spread,
        min_timestamp: min_ts,
    }
}

impl<'a> T<'a> {
    fn xlm(&self) -> String {
        String::from_str(&self.env, "XLM")
    }
    /// Reflector XLM at `usd_e14` (14 decimals), timestamp in seconds
    fn set_refl(&self, usd_e14: i128, ts: u64) {
        self.refl.set_price(&symbol_short!("XLM"), &usd_e14, &ts);
    }
    /// RedStone XLM at `usd_e8` (8 decimals), timestamp in seconds (stored as ms)
    fn set_rs(&self, usd_e8: u128, ts: u64) {
        self.rs.set_feed(
            &self.xlm(),
            &U256::from_u128(&self.env, usd_e8),
            &(ts * 1000),
        );
    }
    fn sources(&self) -> Vec<OracleSource> {
        vec![
            &self.env,
            OracleSource::Reflector(self.refl.address.clone(), symbol_short!("XLM")),
            OracleSource::RedStone(self.rs.address.clone(), self.xlm()),
        ]
    }
}

// ---------------- happy paths ----------------

#[test]
fn two_sources_median_is_mean_and_normalised() {
    let t = setup();
    t.set_refl(12 * E14 / 100, NOW - 10); // $0.12
    t.set_rs(12_200_000, NOW - 100); // $0.122
    let p = t.guard.check(&t.sources(), &cfg(3600, 500, 0));
    assert_eq!(p.min, 12 * E14 / 100);
    assert_eq!(p.max, 122 * E14 / 1000);
    assert_eq!(p.median, 121 * E14 / 1000);
    assert_eq!(p.sources, 2);
    assert_eq!(p.oldest_timestamp, NOW - 100);
    // (0.122-0.12)/0.121 = 165 bps
    assert_eq!(p.spread_bps, 165);
}

#[test]
fn three_sources_odd_median() {
    let t = setup();
    let refl2 = MockReflectorClient::new(&t.env, &t.env.register(MockReflector, ()));
    refl2.set_decimals(&7);
    refl2.set_price(&symbol_short!("XLM"), &1_190_000, &(NOW - 5)); // $0.119 at 7 dec
    t.set_refl(12 * E14 / 100, NOW - 10);
    t.set_rs(12_500_000, NOW - 10);
    let mut s = t.sources();
    s.push_back(OracleSource::Reflector(
        refl2.address.clone(),
        symbol_short!("XLM"),
    ));
    let p = t.guard.check(&s, &cfg(3600, 1000, 0));
    assert_eq!(p.median, 12 * E14 / 100);
    assert_eq!(p.min, 119 * E14 / 1000);
    assert_eq!(p.max, 125 * E14 / 1000);
}

#[test]
fn boundary_values_pass() {
    let t = setup();
    // exactly max_age old, exactly min_timestamp, spread exactly at limit
    t.set_refl(100 * E14, NOW - 600);
    t.set_rs(10_100_000_000, NOW - 600); // $101
                                         // spread = 1 / 100.5 = 99.5 bps -> floor 99
    let p = t.guard.check(&t.sources(), &cfg(600, 99, NOW - 600));
    assert_eq!(p.spread_bps, 99);
}

#[test]
fn future_within_skew_passes() {
    let t = setup();
    t.set_refl(E14, NOW + 60);
    t.set_rs(100_000_000, NOW);
    assert!(t.guard.try_check(&t.sources(), &cfg(60, 0, 0)).is_ok());
}

// ---------------- rejection paths ----------------

fn err(t: &T, s: &Vec<OracleSource>, c: &GuardConfig) -> GuardError {
    t.guard.try_check(s, c).unwrap_err().unwrap()
}

#[test]
fn rejects_no_sources() {
    let t = setup();
    assert_eq!(
        err(&t, &Vec::new(&t.env), &cfg(60, 100, 0)),
        GuardError::NoSources
    );
}

#[test]
fn rejects_too_many_sources() {
    let t = setup();
    t.set_refl(E14, NOW);
    let mut s = Vec::new(&t.env);
    for _ in 0..6 {
        s.push_back(OracleSource::Reflector(
            t.refl.address.clone(),
            symbol_short!("XLM"),
        ));
    }
    assert_eq!(err(&t, &s, &cfg(60, 100, 0)), GuardError::TooManySources);
}

#[test]
fn rejects_reflector_missing_asset() {
    let t = setup();
    t.set_rs(100_000_000, NOW);
    // reflector has no XLM price -> None
    assert_eq!(
        err(&t, &t.sources(), &cfg(60, 100, 0)),
        GuardError::SourceUnavailable
    );
}

#[test]
fn rejects_redstone_error() {
    let t = setup();
    t.set_refl(E14, NOW);
    // redstone has no feed -> contract error
    assert_eq!(
        err(&t, &t.sources(), &cfg(60, 100, 0)),
        GuardError::SourceUnavailable
    );
}

#[test]
fn rejects_nonexistent_oracle_contract() {
    let t = setup();
    t.set_refl(E14, NOW);
    let s = vec![
        &t.env,
        OracleSource::Reflector(t.refl.address.clone(), symbol_short!("XLM")),
        OracleSource::RedStone(Address::generate(&t.env), t.xlm()),
    ];
    assert_eq!(err(&t, &s, &cfg(60, 100, 0)), GuardError::SourceUnavailable);
}

#[test]
fn rejects_wrong_interface_contract() {
    // pointing a RedStone source at a Reflector contract must fail closed, not panic
    let t = setup();
    t.set_refl(E14, NOW);
    let s = vec![
        &t.env,
        OracleSource::RedStone(t.refl.address.clone(), t.xlm()),
    ];
    assert_eq!(err(&t, &s, &cfg(60, 100, 0)), GuardError::SourceUnavailable);
}

#[test]
fn rejects_zero_and_negative_reflector_price() {
    let t = setup();
    t.set_rs(100_000_000, NOW);
    t.set_refl(0, NOW);
    assert_eq!(
        err(&t, &t.sources(), &cfg(60, 100, 0)),
        GuardError::InvalidPrice
    );
    t.set_refl(-5, NOW);
    assert_eq!(
        err(&t, &t.sources(), &cfg(60, 100, 0)),
        GuardError::InvalidPrice
    );
}

#[test]
fn rejects_redstone_zero_and_huge_price() {
    let t = setup();
    t.set_refl(E14, NOW);
    t.set_rs(0, NOW);
    assert_eq!(
        err(&t, &t.sources(), &cfg(60, 100, 0)),
        GuardError::InvalidPrice
    );
    // > u128 -> invalid
    let huge = U256::from_u128(&t.env, u128::MAX).add(&U256::from_u32(&t.env, 1));
    t.rs.set_feed(&t.xlm(), &huge, &(NOW * 1000));
    assert_eq!(
        err(&t, &t.sources(), &cfg(60, 100, 0)),
        GuardError::InvalidPrice
    );
    // fits u128 but overflows when rescaled to 14 decimals -> invalid
    t.set_rs(u128::MAX / 2, NOW);
    assert_eq!(
        err(&t, &t.sources(), &cfg(60, 100, 0)),
        GuardError::InvalidPrice
    );
}

#[test]
fn rejects_stale_reflector() {
    let t = setup();
    t.set_refl(E14, NOW - 601);
    t.set_rs(100_000_000, NOW);
    assert_eq!(
        err(&t, &t.sources(), &cfg(600, 100, 0)),
        GuardError::StalePrice
    );
}

#[test]
fn rejects_stale_redstone_using_millisecond_timestamp() {
    let t = setup();
    t.set_refl(E14, NOW);
    t.set_rs(100_000_000, NOW - 601);
    assert_eq!(
        err(&t, &t.sources(), &cfg(600, 100, 0)),
        GuardError::StalePrice
    );
}

#[test]
fn rejects_future_timestamp() {
    let t = setup();
    t.set_refl(E14, NOW + 61);
    t.set_rs(100_000_000, NOW);
    assert_eq!(
        err(&t, &t.sources(), &cfg(600, 100, 0)),
        GuardError::FutureTimestamp
    );
}

#[test]
fn rejects_price_older_than_min_timestamp() {
    let t = setup();
    t.set_refl(E14, NOW - 10);
    t.set_rs(100_000_000, NOW - 10);
    assert_eq!(
        err(&t, &t.sources(), &cfg(600, 100, NOW - 9)),
        GuardError::TooEarly
    );
}

#[test]
fn rejects_divergence() {
    let t = setup();
    t.set_refl(100 * E14, NOW);
    t.set_rs(10_200_000_000, NOW); // $102: spread = 2/101 = 198 bps
    assert_eq!(
        err(&t, &t.sources(), &cfg(600, 197, 0)),
        GuardError::Divergence
    );
    assert!(t.guard.try_check(&t.sources(), &cfg(600, 198, 0)).is_ok());
}

#[test]
fn one_bad_source_rejects_even_if_others_agree() {
    let t = setup();
    let refl2 = MockReflectorClient::new(&t.env, &t.env.register(MockReflector, ()));
    refl2.set_price(&symbol_short!("XLM"), &E14, &(NOW - 10_000)); // stale
    t.set_refl(E14, NOW);
    t.set_rs(100_000_000, NOW);
    let mut s = t.sources();
    s.push_back(OracleSource::Reflector(
        refl2.address.clone(),
        symbol_short!("XLM"),
    ));
    assert_eq!(err(&t, &s, &cfg(600, 100, 0)), GuardError::StalePrice);
}

// ---------------- readings() ----------------

#[test]
fn readings_report_each_status_without_failing() {
    let t = setup();
    t.set_refl(E14, NOW - 1000);
    let r = t.guard.readings(&t.sources(), &cfg(600, 100, 0));
    assert_eq!(r.len(), 2);
    assert_eq!(r.get(0).unwrap().status, ReadingStatus::Stale);
    assert_eq!(r.get(0).unwrap().price, E14);
    assert_eq!(r.get(1).unwrap().status, ReadingStatus::Unavailable);
}

// ---------------- pure aggregation ----------------

#[test]
fn aggregate_even_median_no_overflow() {
    let big = i128::MAX - 1;
    let p = aggregate(&[big, big], 0, 0).unwrap();
    assert_eq!(p.median, big);
    let p = aggregate(&[3, 4], 0, u32::MAX).unwrap();
    assert_eq!(p.median, 3); // (3+4)/2 floored
    assert_eq!(aggregate(&[], 0, 0), Err(GuardError::NoSources));
    assert_eq!(
        aggregate(&[1, 2, 3, 4, 5, 6], 0, u32::MAX),
        Err(GuardError::TooManySources)
    );
}

#[test]
fn aggregate_unsorted_input() {
    let p = aggregate(&[50, 10, 30, 20, 40], 7, u32::MAX).unwrap();
    assert_eq!(
        (p.median, p.min, p.max, p.oldest_timestamp),
        (30, 10, 50, 7)
    );
}
