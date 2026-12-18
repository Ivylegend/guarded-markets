#![no_std]
//! Oracle guard: reads N oracle feeds, rejects stale / missing / divergent readings,
//! and returns the median. Stateless — safe to call from any contract or simulate from a UI.

use pm_common::{
    GuardConfig, GuardError, GuardInterface, GuardedPrice, OracleSource, Reading, ReadingStatus,
    MAX_FUTURE_SKEW_SECS, MAX_SOURCES, PRICE_DECIMALS,
};
use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, Address, Env, String, Symbol, Vec, U256,
};

// ---------- external oracle interfaces (verified on testnet, see docs/ORACLES.md) ----------

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReflectorPriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "ReflectorClient")]
pub trait Reflector {
    fn lastprice(env: Env, asset: Asset) -> Option<ReflectorPriceData>;
    fn decimals(env: Env) -> u32;
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RedStonePriceData {
    pub package_timestamp: u64,
    pub price: U256,
    pub write_timestamp: u64,
}

#[contractclient(name = "RedStoneClient")]
pub trait RedStone {
    fn read_price_data_for_feed(
        env: Env,
        feed_id: String,
    ) -> Result<RedStonePriceData, soroban_sdk::Error>;
}

/// RedStone does not expose decimals; 8 is confirmed empirically against Reflector.
pub const REDSTONE_DECIMALS: u32 = 8;

// ---------- normalisation helpers ----------

fn rescale(price: i128, from_decimals: u32) -> Option<i128> {
    if from_decimals <= PRICE_DECIMALS {
        let f = 10i128.checked_pow(PRICE_DECIMALS - from_decimals)?;
        price.checked_mul(f)
    } else {
        let f = 10i128.checked_pow(from_decimals - PRICE_DECIMALS)?;
        Some(price / f)
    }
}

/// Raw fetch: Ok((price14, ts_secs)) or the status explaining why it failed.
fn fetch(env: &Env, src: &OracleSource) -> Result<(i128, u64), ReadingStatus> {
    match src {
        OracleSource::Reflector(addr, sym) => {
            let c = ReflectorClient::new(env, addr);
            let pd = match c.try_lastprice(&Asset::Other(sym.clone())) {
                Ok(Ok(Some(pd))) => pd,
                _ => return Err(ReadingStatus::Unavailable),
            };
            let dec = match c.try_decimals() {
                Ok(Ok(d)) => d,
                _ => return Err(ReadingStatus::Unavailable),
            };
            if pd.price <= 0 || dec > 38 {
                return Err(ReadingStatus::Invalid);
            }
            let p = rescale(pd.price, dec).ok_or(ReadingStatus::Invalid)?;
            Ok((p, pd.timestamp))
        }
        OracleSource::RedStone(addr, feed) => {
            let c = RedStoneClient::new(env, addr);
            let pd = match c.try_read_price_data_for_feed(feed) {
                Ok(Ok(pd)) => pd,
                _ => return Err(ReadingStatus::Unavailable),
            };
            let raw = pd.price.to_u128().ok_or(ReadingStatus::Invalid)?;
            if raw == 0 || raw > i128::MAX as u128 {
                return Err(ReadingStatus::Invalid);
            }
            let p = rescale(raw as i128, REDSTONE_DECIMALS).ok_or(ReadingStatus::Invalid)?;
            // package_timestamp is unix milliseconds.
            Ok((p, pd.package_timestamp / 1000))
        }
    }
}

fn read_one(env: &Env, src: &OracleSource, cfg: &GuardConfig) -> Reading {
    let now = env.ledger().timestamp();
    match fetch(env, src) {
        Err(status) => Reading {
            price: 0,
            timestamp: 0,
            status,
        },
        Ok((price, timestamp)) => {
            let status = if price <= 0 {
                ReadingStatus::Invalid
            } else if timestamp > now.saturating_add(MAX_FUTURE_SKEW_SECS) {
                ReadingStatus::Future
            } else if now.saturating_sub(timestamp) > cfg.max_age_secs {
                ReadingStatus::Stale
            } else if timestamp < cfg.min_timestamp {
                ReadingStatus::TooEarly
            } else {
                ReadingStatus::Ok
            };
            Reading {
                price,
                timestamp,
                status,
            }
        }
    }
}

fn status_to_error(s: ReadingStatus) -> GuardError {
    match s {
        ReadingStatus::Ok => GuardError::Overflow, // unreachable by construction
        ReadingStatus::Unavailable => GuardError::SourceUnavailable,
        ReadingStatus::Invalid => GuardError::InvalidPrice,
        ReadingStatus::Stale => GuardError::StalePrice,
        ReadingStatus::Future => GuardError::FutureTimestamp,
        ReadingStatus::TooEarly => GuardError::TooEarly,
    }
}

/// Pure aggregation step, separated for unit testing: median + spread rule.
pub fn aggregate(
    prices: &[i128],
    oldest: u64,
    max_spread_bps: u32,
) -> Result<GuardedPrice, GuardError> {
    let n = prices.len();
    if n == 0 {
        return Err(GuardError::NoSources);
    }
    if n > MAX_SOURCES as usize {
        return Err(GuardError::TooManySources);
    }
    let mut buf = [0i128; MAX_SOURCES as usize];
    buf[..n].copy_from_slice(prices);
    let s = &mut buf[..n];
    s.sort_unstable();
    let min = s[0];
    let max = s[n - 1];
    let median = if n % 2 == 1 {
        s[n / 2]
    } else {
        // average without overflow: a/2 + b/2 + (a%2 + b%2)/2
        let (a, b) = (s[n / 2 - 1], s[n / 2]);
        a / 2 + b / 2 + (a % 2 + b % 2) / 2
    };
    if median <= 0 {
        return Err(GuardError::InvalidPrice);
    }
    let diff = max.checked_sub(min).ok_or(GuardError::Overflow)?;
    let spread = diff.checked_mul(10_000).ok_or(GuardError::Overflow)? / median;
    let spread_bps: u32 = if spread > u32::MAX as i128 {
        u32::MAX
    } else {
        spread as u32
    };
    if spread_bps > max_spread_bps {
        return Err(GuardError::Divergence);
    }
    Ok(GuardedPrice {
        median,
        min,
        max,
        spread_bps,
        oldest_timestamp: oldest,
        sources: n as u32,
    })
}

#[contract]
pub struct OracleGuard;

#[contractimpl]
impl GuardInterface for OracleGuard {
    fn check(
        env: Env,
        sources: Vec<OracleSource>,
        cfg: GuardConfig,
    ) -> Result<GuardedPrice, GuardError> {
        if sources.is_empty() {
            return Err(GuardError::NoSources);
        }
        if sources.len() > MAX_SOURCES {
            return Err(GuardError::TooManySources);
        }
        let mut prices = [0i128; MAX_SOURCES as usize];
        let mut oldest = u64::MAX;
        let mut i = 0usize;
        for src in sources.iter() {
            let r = read_one(&env, &src, &cfg);
            if r.status != ReadingStatus::Ok {
                return Err(status_to_error(r.status));
            }
            prices[i] = r.price;
            oldest = oldest.min(r.timestamp);
            i += 1;
        }
        aggregate(&prices[..i], oldest, cfg.max_spread_bps)
    }

    fn readings(env: Env, sources: Vec<OracleSource>, cfg: GuardConfig) -> Vec<Reading> {
        let mut out = Vec::new(&env);
        for src in sources.iter().take(MAX_SOURCES as usize) {
            out.push_back(read_one(&env, &src, &cfg));
        }
        out
    }
}

#[cfg(test)]
mod test;
