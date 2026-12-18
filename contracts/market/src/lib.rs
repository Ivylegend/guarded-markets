#![no_std]
//! Binary price markets ("Will ASSET be >= STRIKE at EXPIRY?") using complete sets + a
//! constant-product pool, resolved through the oracle guard. See docs/DESIGN.md.

use pm_common::{GuardClient, GuardConfig, OracleSource, MAX_SOURCES};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
    String, Vec,
};

pub const MAX_FEE_BPS: u32 = 500;
pub const MIN_REFUND_DELAY: u64 = 60;
const DAY_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 7 * DAY_LEDGERS;
const TTL_EXTEND: u32 = 30 * DAY_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Paused = 3,
    MarketNotFound = 4,
    InvalidParams = 5,
    InvalidAmount = 6,
    MarketExpired = 7,
    NotExpired = 8,
    NotOpen = 9,
    RefundWindowOpen = 10,
    ResolveWindowClosed = 11,
    Slippage = 12,
    InsufficientShares = 13,
    InsufficientLiquidity = 14,
    NothingToClaim = 15,
    NotSettled = 16,
    Overflow = 17,
    AlreadyWithdrawn = 18,
    NoPendingAdmin = 19,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    Open = 0,
    Resolved = 1,
    Refunding = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MarketParams {
    pub question: String,
    pub sources: Vec<OracleSource>,
    /// 14-decimal price. YES wins iff guarded median >= strike.
    pub strike: i128,
    pub expiry: u64,
    pub collateral: Address,
    pub fee_bps: u32,
    pub max_age_secs: u64,
    pub max_spread_bps: u32,
    /// Seconds after expiry when an unresolved market can be cancelled into refunds.
    pub refund_delay: u64,
    /// Initial collateral the creator puts into the pool.
    pub liquidity: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Market {
    pub id: u32,
    pub params: MarketParams,
    pub creator: Address,
    pub status: Status,
    pub outcome_yes: bool,
    pub resolved_price: i128,
    pub pool_yes: i128,
    pub pool_no: i128,
    /// Complete sets outstanding (== total YES supply == total NO supply) while Open.
    pub sets: i128,
    /// Fees owed to the creator.
    pub fees: i128,
    /// Collateral currently held for this market. Equals sets + fees while Open.
    pub locked: i128,
    pub lp_withdrawn: bool,
    pub volume: i128,
    /// Guard contract snapshotted at creation. `set_guard` never affects existing markets.
    pub guard: Address,
}

#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Position {
    pub yes: i128,
    pub no: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ResolveResult {
    /// (outcome_yes, guarded median price)
    Resolved(bool, i128),
    /// Guard error code (see pm_common::GuardError); 0 = guard call itself failed.
    Rejected(u32),
}

#[contracttype]
enum DataKey {
    Admin,
    PendingAdmin,
    Guard,
    Paused,
    NextId,
    Market(u32),
    Pos(u32, Address),
}

// ---------------- events ----------------

#[contractevent]
pub struct MarketCreated {
    #[topic]
    pub id: u32,
    pub strike: i128,
    pub expiry: u64,
    pub liquidity: i128,
}

#[contractevent]
pub struct Trade {
    #[topic]
    pub id: u32,
    #[topic]
    pub user: Address,
    pub is_buy: bool,
    pub yes: bool,
    pub collateral: i128,
    pub shares: i128,
    pub fee: i128,
}

#[contractevent]
pub struct Resolved {
    #[topic]
    pub id: u32,
    pub outcome_yes: bool,
    pub price: i128,
}

#[contractevent]
pub struct ResolveRejected {
    #[topic]
    pub id: u32,
    pub code: u32,
}

#[contractevent]
pub struct Cancelled {
    #[topic]
    pub id: u32,
}

#[contractevent]
pub struct Claimed {
    #[topic]
    pub id: u32,
    #[topic]
    pub user: Address,
    pub amount: i128,
}

#[contractevent]
pub struct LpWithdrawn {
    #[topic]
    pub id: u32,
    pub amount: i128,
}

#[contractevent]
pub struct PausedSet {
    pub paused: bool,
}

#[contractevent]
pub struct AdminProposed {
    pub current: Address,
    pub proposed: Address,
}

#[contractevent]
pub struct AdminChanged {
    pub admin: Address,
    pub guard: Address,
}

// ---------------- math (pure, unit-tested) ----------------

fn ceil_div(a: i128, b: i128) -> Result<i128, Error> {
    if b <= 0 || a < 0 {
        return Err(Error::Overflow);
    }
    let q = a / b;
    Ok(if a % b == 0 { q } else { q + 1 })
}

pub fn fee_of(amount: i128, fee_bps: u32) -> Result<i128, Error> {
    ceil_div(
        amount.checked_mul(fee_bps as i128).ok_or(Error::Overflow)?,
        10_000,
    )
}

/// Shares received for `net` collateral (after fee) when buying the side with reserve `r_buy`
/// against opposite reserve `r_other`. Returns (shares_out, new_r_buy, new_r_other).
pub fn buy_math(r_buy: i128, r_other: i128, net: i128) -> Result<(i128, i128, i128), Error> {
    let k = r_buy.checked_mul(r_other).ok_or(Error::Overflow)?;
    let b1 = r_buy.checked_add(net).ok_or(Error::Overflow)?;
    let o1 = r_other.checked_add(net).ok_or(Error::Overflow)?;
    let b2 = ceil_div(k, o1)?;
    let out = b1.checked_sub(b2).ok_or(Error::Overflow)?;
    Ok((out, b2, o1))
}

/// Shares that must be paid in to withdraw exactly `r` collateral (gross, before fee) by selling
/// the side with reserve `r_sell`. Returns (shares_in, new_r_sell, new_r_other).
pub fn sell_math(r_sell: i128, r_other: i128, r: i128) -> Result<(i128, i128, i128), Error> {
    if r >= r_other {
        return Err(Error::InsufficientLiquidity);
    }
    let k = r_sell.checked_mul(r_other).ok_or(Error::Overflow)?;
    let o1 = r_other - r;
    let s1 = ceil_div(k, o1)?; // new sell-side reserve
    let shares_in = s1
        .checked_sub(r_sell)
        .ok_or(Error::Overflow)?
        .checked_add(r)
        .ok_or(Error::Overflow)?;
    Ok((shares_in, s1, o1))
}

// ---------------- storage helpers ----------------

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn load(env: &Env, id: u32) -> Result<Market, Error> {
    let key = DataKey::Market(id);
    let m: Market = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::MarketNotFound)?;
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    Ok(m)
}

fn save(env: &Env, m: &Market) {
    let key = DataKey::Market(m.id);
    env.storage().persistent().set(&key, m);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

fn load_pos(env: &Env, id: u32, user: &Address) -> Position {
    env.storage()
        .persistent()
        .get(&DataKey::Pos(id, user.clone()))
        .unwrap_or_default()
}

fn save_pos(env: &Env, id: u32, user: &Address, p: &Position) {
    let key = DataKey::Pos(id, user.clone());
    if p.yes == 0 && p.no == 0 {
        env.storage().persistent().remove(&key);
    } else {
        env.storage().persistent().set(&key, p);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    }
}

fn admin(env: &Env) -> Result<Address, Error> {
    env.storage()
        .instance()
        .get(&DataKey::Admin)
        .ok_or(Error::NotInitialized)
}

fn require_admin(env: &Env) -> Result<Address, Error> {
    let a = admin(env)?;
    a.require_auth();
    Ok(a)
}

fn not_paused(env: &Env) -> Result<(), Error> {
    if env
        .storage()
        .instance()
        .get(&DataKey::Paused)
        .unwrap_or(false)
    {
        return Err(Error::Paused);
    }
    Ok(())
}

fn open_for_trading(env: &Env, m: &Market) -> Result<(), Error> {
    if m.status != Status::Open {
        return Err(Error::NotOpen);
    }
    if env.ledger().timestamp() >= m.params.expiry {
        return Err(Error::MarketExpired);
    }
    Ok(())
}

fn pay(env: &Env, m: &Market, to: &Address, amount: i128) {
    if amount > 0 {
        token::Client::new(env, &m.params.collateral).transfer(
            &env.current_contract_address(),
            to,
            &amount,
        );
    }
}

#[contract]
pub struct PredictionMarket;

#[contractimpl]
impl PredictionMarket {
    pub fn init(env: Env, admin: Address, guard: Address) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(Error::AlreadyInitialized);
        }
        admin.require_auth();
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Guard, &guard);
        env.storage().instance().set(&DataKey::Paused, &false);
        env.storage().instance().set(&DataKey::NextId, &0u32);
        bump_instance(&env);
        AdminChanged { admin, guard }.publish(&env);
        Ok(())
    }

    // ---------- admin ----------

    pub fn set_paused(env: Env, paused: bool) -> Result<(), Error> {
        require_admin(&env)?;
        env.storage().instance().set(&DataKey::Paused, &paused);
        bump_instance(&env);
        PausedSet { paused }.publish(&env);
        Ok(())
    }

    /// Step 1 of 2: the current admin nominates a new admin. Nothing changes until they accept.
    pub fn propose_admin(env: Env, new_admin: Address) -> Result<(), Error> {
        let current = require_admin(&env)?;
        env.storage().instance().set(&DataKey::PendingAdmin, &new_admin);
        bump_instance(&env);
        AdminProposed { current, proposed: new_admin }.publish(&env);
        Ok(())
    }

    /// Step 2 of 2: the nominated address accepts (signs with its own wallet).
    pub fn accept_admin(env: Env) -> Result<(), Error> {
        let new_admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::PendingAdmin)
            .ok_or(Error::NoPendingAdmin)?;
        new_admin.require_auth();
        env.storage().instance().set(&DataKey::Admin, &new_admin);
        env.storage().instance().remove(&DataKey::PendingAdmin);
        let guard: Address = env
            .storage()
            .instance()
            .get(&DataKey::Guard)
            .ok_or(Error::NotInitialized)?;
        AdminChanged {
            admin: new_admin,
            guard,
        }
        .publish(&env);
        Ok(())
    }

    /// Guard used by markets created from now on. Existing markets keep their own snapshot.
    pub fn set_guard(env: Env, guard: Address) -> Result<(), Error> {
        let a = require_admin(&env)?;
        env.storage().instance().set(&DataKey::Guard, &guard);
        AdminChanged { admin: a, guard }.publish(&env);
        Ok(())
    }

    pub fn create_market(env: Env, params: MarketParams) -> Result<u32, Error> {
        let creator = require_admin(&env)?;
        not_paused(&env)?;
        let now = env.ledger().timestamp();
        let p = &params;
        if p.expiry <= now
            || p.sources.is_empty()
            || p.sources.len() > MAX_SOURCES
            || p.strike <= 0
            || p.fee_bps > MAX_FEE_BPS
            || p.max_age_secs == 0
            || p.max_spread_bps > 10_000
            || p.refund_delay < MIN_REFUND_DELAY
            || p.expiry.checked_add(p.refund_delay).is_none()
        {
            return Err(Error::InvalidParams);
        }
        if p.liquidity <= 0 {
            return Err(Error::InvalidAmount);
        }
        token::Client::new(&env, &p.collateral).transfer(
            &creator,
            &env.current_contract_address(),
            &p.liquidity,
        );

        let id: u32 = env.storage().instance().get(&DataKey::NextId).unwrap_or(0);
        env.storage().instance().set(
            &DataKey::NextId,
            &(id.checked_add(1).ok_or(Error::Overflow)?),
        );
        bump_instance(&env);
        let guard: Address = env
            .storage()
            .instance()
            .get(&DataKey::Guard)
            .ok_or(Error::NotInitialized)?;
        let m = Market {
            id,
            guard,
            creator,
            status: Status::Open,
            outcome_yes: false,
            resolved_price: 0,
            pool_yes: p.liquidity,
            pool_no: p.liquidity,
            sets: p.liquidity,
            fees: 0,
            locked: p.liquidity,
            lp_withdrawn: false,
            volume: 0,
            params: params.clone(),
        };
        save(&env, &m);
        MarketCreated {
            id,
            strike: params.strike,
            expiry: params.expiry,
            liquidity: params.liquidity,
        }
        .publish(&env);
        Ok(id)
    }

    // ---------- trading ----------

    /// Buy YES (`yes = true`) or NO shares with `amount` collateral. Returns shares received.
    pub fn buy(
        env: Env,
        user: Address,
        id: u32,
        yes: bool,
        amount: i128,
        min_out: i128,
    ) -> Result<i128, Error> {
        user.require_auth();
        not_paused(&env)?;
        if amount <= 0 || min_out < 0 {
            return Err(Error::InvalidAmount);
        }
        let mut m = load(&env, id)?;
        open_for_trading(&env, &m)?;
        let fee = fee_of(amount, m.params.fee_bps)?;
        let net = amount - fee;
        if net <= 0 {
            return Err(Error::InvalidAmount);
        }
        let (out, nb, no) = if yes {
            buy_math(m.pool_yes, m.pool_no, net)?
        } else {
            buy_math(m.pool_no, m.pool_yes, net)?
        };
        if out < min_out || out <= 0 {
            return Err(Error::Slippage);
        }
        if yes {
            m.pool_yes = nb;
            m.pool_no = no;
        } else {
            m.pool_no = nb;
            m.pool_yes = no;
        }
        m.sets = m.sets.checked_add(net).ok_or(Error::Overflow)?;
        m.fees = m.fees.checked_add(fee).ok_or(Error::Overflow)?;
        m.locked = m.locked.checked_add(amount).ok_or(Error::Overflow)?;
        m.volume = m.volume.checked_add(amount).ok_or(Error::Overflow)?;

        token::Client::new(&env, &m.params.collateral).transfer(
            &user,
            &env.current_contract_address(),
            &amount,
        );
        let mut pos = load_pos(&env, id, &user);
        if yes {
            pos.yes = pos.yes.checked_add(out).ok_or(Error::Overflow)?;
        } else {
            pos.no = pos.no.checked_add(out).ok_or(Error::Overflow)?;
        }
        save_pos(&env, id, &user, &pos);
        save(&env, &m);
        Trade {
            id,
            user,
            is_buy: true,
            yes,
            collateral: amount,
            shares: out,
            fee,
        }
        .publish(&env);
        Ok(out)
    }

    /// Sell shares for exactly `collateral_out` gross collateral (user receives it minus fee),
    /// paying at most `max_shares_in`. Returns shares paid in.
    pub fn sell(
        env: Env,
        user: Address,
        id: u32,
        yes: bool,
        collateral_out: i128,
        max_shares_in: i128,
    ) -> Result<i128, Error> {
        user.require_auth();
        not_paused(&env)?;
        if collateral_out <= 0 {
            return Err(Error::InvalidAmount);
        }
        let mut m = load(&env, id)?;
        open_for_trading(&env, &m)?;
        let (shares_in, ns, no) = if yes {
            sell_math(m.pool_yes, m.pool_no, collateral_out)?
        } else {
            sell_math(m.pool_no, m.pool_yes, collateral_out)?
        };
        if shares_in > max_shares_in {
            return Err(Error::Slippage);
        }
        let mut pos = load_pos(&env, id, &user);
        let bal = if yes { pos.yes } else { pos.no };
        if bal < shares_in {
            return Err(Error::InsufficientShares);
        }
        let fee = fee_of(collateral_out, m.params.fee_bps)?;
        let payout = collateral_out - fee;
        if payout <= 0 {
            return Err(Error::InvalidAmount);
        }
        if yes {
            pos.yes -= shares_in;
            m.pool_yes = ns;
            m.pool_no = no;
        } else {
            pos.no -= shares_in;
            m.pool_no = ns;
            m.pool_yes = no;
        }
        m.sets = m.sets.checked_sub(collateral_out).ok_or(Error::Overflow)?;
        m.fees = m.fees.checked_add(fee).ok_or(Error::Overflow)?;
        m.locked = m.locked.checked_sub(payout).ok_or(Error::Overflow)?;
        m.volume = m
            .volume
            .checked_add(collateral_out)
            .ok_or(Error::Overflow)?;
        save_pos(&env, id, &user, &pos);
        save(&env, &m);
        pay(&env, &m, &user, payout);
        Trade {
            id,
            user,
            is_buy: false,
            yes,
            collateral: payout,
            shares: shares_in,
            fee,
        }
        .publish(&env);
        Ok(shares_in)
    }

    // ---------- settlement ----------

    /// Permissionless. After expiry, read the guarded oracle median. If the guard rejects, the
    /// call still succeeds, emits `ResolveRejected`, and leaves the market Open for a retry.
    pub fn resolve(env: Env, id: u32) -> Result<ResolveResult, Error> {
        let mut m = load(&env, id)?;
        if m.status != Status::Open {
            return Err(Error::NotOpen);
        }
        let now = env.ledger().timestamp();
        if now < m.params.expiry {
            return Err(Error::NotExpired);
        }
        if now >= m.params.expiry + m.params.refund_delay {
            return Err(Error::ResolveWindowClosed);
        }
        // Use the guard snapshotted at creation, never the current global one.
        let guard = m.guard.clone();
        let cfg = GuardConfig {
            max_age_secs: m.params.max_age_secs,
            max_spread_bps: m.params.max_spread_bps,
            min_timestamp: m.params.expiry,
        };
        let res = GuardClient::new(&env, &guard).try_check(&m.params.sources, &cfg);
        match res {
            Ok(Ok(p)) => {
                m.status = Status::Resolved;
                m.outcome_yes = p.median >= m.params.strike;
                m.resolved_price = p.median;
                save(&env, &m);
                Resolved {
                    id,
                    outcome_yes: m.outcome_yes,
                    price: p.median,
                }
                .publish(&env);
                Ok(ResolveResult::Resolved(m.outcome_yes, p.median))
            }
            Err(Ok(e)) => {
                ResolveRejected { id, code: e as u32 }.publish(&env);
                Ok(ResolveResult::Rejected(e as u32))
            }
            _ => {
                ResolveRejected { id, code: 0 }.publish(&env);
                Ok(ResolveResult::Rejected(0))
            }
        }
    }

    /// Permissionless. If the market is still unresolved `refund_delay` seconds after expiry,
    /// switch it to refunds so funds are never locked.
    pub fn cancel(env: Env, id: u32) -> Result<(), Error> {
        let mut m = load(&env, id)?;
        if m.status != Status::Open {
            return Err(Error::NotOpen);
        }
        if env.ledger().timestamp() < m.params.expiry + m.params.refund_delay {
            return Err(Error::RefundWindowOpen);
        }
        m.status = Status::Refunding;
        save(&env, &m);
        Cancelled { id }.publish(&env);
        Ok(())
    }

    /// Winners get 1 collateral per winning share; in refunds every share gets 1/2. Works when paused.
    pub fn claim(env: Env, user: Address, id: u32) -> Result<i128, Error> {
        user.require_auth();
        let mut m = load(&env, id)?;
        let pos = load_pos(&env, id, &user);
        let payout = match m.status {
            Status::Open => return Err(Error::NotSettled),
            Status::Resolved => {
                if m.outcome_yes {
                    pos.yes
                } else {
                    pos.no
                }
            }
            Status::Refunding => pos.yes.checked_add(pos.no).ok_or(Error::Overflow)? / 2,
        };
        if pos.yes == 0 && pos.no == 0 {
            return Err(Error::NothingToClaim);
        }
        m.locked = m.locked.checked_sub(payout).ok_or(Error::Overflow)?;
        save_pos(&env, id, &user, &Position::default());
        save(&env, &m);
        pay(&env, &m, &user, payout);
        Claimed {
            id,
            user,
            amount: payout,
        }
        .publish(&env);
        Ok(payout)
    }

    /// Creator withdraws the pool's settled shares plus accrued fees. Works when paused.
    pub fn withdraw_lp(env: Env, id: u32) -> Result<i128, Error> {
        let mut m = load(&env, id)?;
        m.creator.require_auth();
        if m.lp_withdrawn {
            return Err(Error::AlreadyWithdrawn);
        }
        let shares_value = match m.status {
            Status::Open => return Err(Error::NotSettled),
            Status::Resolved => {
                if m.outcome_yes {
                    m.pool_yes
                } else {
                    m.pool_no
                }
            }
            Status::Refunding => m.pool_yes.checked_add(m.pool_no).ok_or(Error::Overflow)? / 2,
        };
        let amount = shares_value.checked_add(m.fees).ok_or(Error::Overflow)?;
        m.locked = m.locked.checked_sub(amount).ok_or(Error::Overflow)?;
        m.lp_withdrawn = true;
        save(&env, &m);
        let creator = m.creator.clone();
        pay(&env, &m, &creator, amount);
        LpWithdrawn { id, amount }.publish(&env);
        Ok(amount)
    }

    // ---------- views ----------

    pub fn get_market(env: Env, id: u32) -> Result<Market, Error> {
        load(&env, id)
    }

    pub fn market_count(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::NextId).unwrap_or(0)
    }

    pub fn get_position(env: Env, id: u32, user: Address) -> Position {
        load_pos(&env, id, &user)
    }

    pub fn quote_buy(env: Env, id: u32, yes: bool, amount: i128) -> Result<i128, Error> {
        let m = load(&env, id)?;
        let net = amount - fee_of(amount, m.params.fee_bps)?;
        if net <= 0 {
            return Err(Error::InvalidAmount);
        }
        let (out, _, _) = if yes {
            buy_math(m.pool_yes, m.pool_no, net)?
        } else {
            buy_math(m.pool_no, m.pool_yes, net)?
        };
        Ok(out)
    }

    /// Shares needed to receive `collateral_out` gross.
    pub fn quote_sell(env: Env, id: u32, yes: bool, collateral_out: i128) -> Result<i128, Error> {
        let m = load(&env, id)?;
        if collateral_out <= 0 {
            return Err(Error::InvalidAmount);
        }
        let (s, _, _) = if yes {
            sell_math(m.pool_yes, m.pool_no, collateral_out)?
        } else {
            sell_math(m.pool_no, m.pool_yes, collateral_out)?
        };
        Ok(s)
    }

    pub fn admin(env: Env) -> Result<Address, Error> {
        admin(&env)
    }

    pub fn guard(env: Env) -> Result<Address, Error> {
        env.storage()
            .instance()
            .get(&DataKey::Guard)
            .ok_or(Error::NotInitialized)
    }

    pub fn pending_admin(env: Env) -> Option<Address> {
        env.storage().instance().get(&DataKey::PendingAdmin)
    }

    pub fn paused(env: Env) -> bool {
        env.storage()
            .instance()
            .get(&DataKey::Paused)
            .unwrap_or(false)
    }
}

#[cfg(test)]
mod test;
