#![no_std]
//! Shared types for the oracle guard and the market, plus the guard client.
//! This crate exports no contract functions, so it can be linked into any contract.

use soroban_sdk::{contractclient, contracterror, contracttype, Address, Env, String, Symbol, Vec};

/// All guard prices are normalised to this many decimals.
pub const PRICE_DECIMALS: u32 = 14;
/// Maximum number of oracle sources the guard will read in one call.
pub const MAX_SOURCES: u32 = 5;
/// Allowed clock skew for oracle timestamps that are ahead of the ledger.
pub const MAX_FUTURE_SKEW_SECS: u64 = 60;

/// One oracle feed. Extensible: add a variant + an adapter in the guard to support more oracles.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum OracleSource {
    /// SEP-40 Reflector feed, read with `lastprice(Asset::Other(symbol))`.
    Reflector(Address, Symbol),
    /// RedStone multi-feed adapter, read with `read_price_data_for_feed(feed_id)`.
    RedStone(Address, String),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardConfig {
    /// Reject if any source's price is older than this.
    pub max_age_secs: u64,
    /// Reject if (max - min) / median exceeds this, in basis points.
    pub max_spread_bps: u32,
    /// Reject if any source's price is older than this absolute unix time (0 = no bound).
    pub min_timestamp: u64,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ReadingStatus {
    Ok = 0,
    Unavailable = 1,
    Invalid = 2,
    Stale = 3,
    Future = 4,
    TooEarly = 5,
}

/// One normalised oracle reading (14-decimal price, unix-seconds timestamp).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reading {
    pub price: i128,
    pub timestamp: u64,
    pub status: ReadingStatus,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardedPrice {
    pub median: i128,
    pub min: i128,
    pub max: i128,
    pub spread_bps: u32,
    /// Oldest timestamp among the sources.
    pub oldest_timestamp: u64,
    pub sources: u32,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum GuardError {
    NoSources = 1,
    TooManySources = 2,
    SourceUnavailable = 3,
    InvalidPrice = 4,
    StalePrice = 5,
    FutureTimestamp = 6,
    TooEarly = 7,
    Divergence = 8,
    Overflow = 9,
}

#[contractclient(name = "GuardClient")]
pub trait GuardInterface {
    /// Read all sources, apply every guard rule, return the median or the first rejection.
    fn check(
        env: Env,
        sources: Vec<OracleSource>,
        cfg: GuardConfig,
    ) -> Result<GuardedPrice, GuardError>;
    /// Read all sources and report each one's normalised value and status. Never fails.
    fn readings(env: Env, sources: Vec<OracleSource>, cfg: GuardConfig) -> Vec<Reading>;
}
