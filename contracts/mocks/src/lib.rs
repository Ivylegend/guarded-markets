#![no_std]
//! Mock Reflector and RedStone contracts for tests only. Their storage layout is arbitrary;
//! only the read interfaces match the real testnet contracts (see docs/ORACLES.md).

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, Address, Env, String, Symbol, U256,
};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
enum RKey {
    Price(Symbol),
    Decimals,
}

#[contract]
pub struct MockReflector;

#[contractimpl]
impl MockReflector {
    pub fn set_decimals(env: Env, d: u32) {
        env.storage().instance().set(&RKey::Decimals, &d);
    }
    pub fn set_price(env: Env, sym: Symbol, price: i128, timestamp: u64) {
        env.storage()
            .instance()
            .set(&RKey::Price(sym), &PriceData { price, timestamp });
    }
    pub fn clear_price(env: Env, sym: Symbol) {
        env.storage().instance().remove(&RKey::Price(sym));
    }
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        match asset {
            Asset::Other(s) => env.storage().instance().get(&RKey::Price(s)),
            Asset::Stellar(_) => None,
        }
    }
    pub fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&RKey::Decimals).unwrap_or(14)
    }
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RsPriceData {
    pub package_timestamp: u64,
    pub price: U256,
    pub write_timestamp: u64,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum RsError {
    MissingFeed = 1100,
}

#[contracttype]
enum SKey {
    Feed(String),
}

#[contract]
pub struct MockRedStone;

#[contractimpl]
impl MockRedStone {
    /// price in 8 decimals, ts in unix **milliseconds**
    pub fn set_feed(env: Env, feed: String, price: U256, package_ts_ms: u64) {
        let pd = RsPriceData {
            package_timestamp: package_ts_ms,
            price,
            write_timestamp: package_ts_ms + 10_000,
        };
        env.storage().instance().set(&SKey::Feed(feed), &pd);
    }
    pub fn clear_feed(env: Env, feed: String) {
        env.storage().instance().remove(&SKey::Feed(feed));
    }
    pub fn read_price_data_for_feed(env: Env, feed_id: String) -> Result<RsPriceData, RsError> {
        env.storage()
            .instance()
            .get(&SKey::Feed(feed_id))
            .ok_or(RsError::MissingFeed)
    }
}
