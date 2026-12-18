#![no_std]
//! TESTNET-ONLY demo stablecoin ("tUSD", 7 decimals) with a public, rate-limited faucet.
//! Implements the SEP-41 token interface so the market treats it like any other token.
//! Exists because Circle testnet USDC needs a trustline + web faucet, which is friction in a demo.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, Env, String,
};

const DAY_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 7 * DAY_LEDGERS;
const TTL_EXTEND: u32 = 30 * DAY_LEDGERS;
pub const FAUCET_AMOUNT: i128 = 1_000 * 10_000_000;
pub const FAUCET_COOLDOWN: u64 = 3_600;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum TokenError {
    AlreadyInitialized = 1,
    InsufficientBalance = 2,
    InsufficientAllowance = 3,
    NegativeAmount = 4,
    FaucetCooldown = 5,
    BadExpiration = 6,
    Overflow = 7,
}

#[contracttype]
#[derive(Clone)]
pub struct AllowanceValue {
    pub amount: i128,
    pub expiration_ledger: u32,
}

#[contracttype]
enum Key {
    Admin,
    Name,
    Symbol,
    Bal(Address),
    Allow(Address, Address),
    LastFaucet(Address),
}

#[contractevent(topics = ["transfer"], data_format = "single-value")]
pub struct Transfer {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent(topics = ["mint"], data_format = "single-value")]
pub struct Mint {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent(topics = ["burn"], data_format = "single-value")]
pub struct Burn {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

#[contractevent(topics = ["approve"])]
pub struct Approve {
    #[topic]
    pub from: Address,
    #[topic]
    pub spender: Address,
    pub amount: i128,
    pub expiration_ledger: u32,
}

fn bal(env: &Env, a: &Address) -> i128 {
    let k = Key::Bal(a.clone());
    let v = env.storage().persistent().get(&k).unwrap_or(0);
    if v != 0 {
        env.storage()
            .persistent()
            .extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
    }
    v
}

fn set_bal(env: &Env, a: &Address, v: i128) {
    let k = Key::Bal(a.clone());
    env.storage().persistent().set(&k, &v);
    env.storage()
        .persistent()
        .extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
}

fn nonneg(a: i128) -> Result<(), TokenError> {
    if a < 0 {
        Err(TokenError::NegativeAmount)
    } else {
        Ok(())
    }
}

fn move_bal(env: &Env, from: &Address, to: &Address, amount: i128) -> Result<(), TokenError> {
    let fb = bal(env, from);
    if fb < amount {
        return Err(TokenError::InsufficientBalance);
    }
    set_bal(env, from, fb - amount);
    let tb = bal(env, to)
        .checked_add(amount)
        .ok_or(TokenError::Overflow)?;
    set_bal(env, to, tb);
    Ok(())
}

fn mint_to(env: &Env, to: &Address, amount: i128) -> Result<(), TokenError> {
    let b = bal(env, to)
        .checked_add(amount)
        .ok_or(TokenError::Overflow)?;
    set_bal(env, to, b);
    Mint {
        to: to.clone(),
        amount,
    }
    .publish(env);
    Ok(())
}

fn allowance_of(env: &Env, from: &Address, spender: &Address) -> i128 {
    let v: Option<AllowanceValue> = env
        .storage()
        .temporary()
        .get(&Key::Allow(from.clone(), spender.clone()));
    match v {
        Some(a) if a.expiration_ledger >= env.ledger().sequence() => a.amount,
        _ => 0,
    }
}

fn spend_allowance(
    env: &Env,
    from: &Address,
    spender: &Address,
    amount: i128,
) -> Result<(), TokenError> {
    let k = Key::Allow(from.clone(), spender.clone());
    let v: Option<AllowanceValue> = env.storage().temporary().get(&k);
    match v {
        Some(mut a) if a.expiration_ledger >= env.ledger().sequence() && a.amount >= amount => {
            a.amount -= amount;
            env.storage().temporary().set(&k, &a);
            Ok(())
        }
        _ => Err(TokenError::InsufficientAllowance),
    }
}

#[contract]
pub struct TestToken;

#[contractimpl]
impl TestToken {
    pub fn __constructor(env: Env, admin: Address, name: String, symbol: String) {
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Name, &name);
        env.storage().instance().set(&Key::Symbol, &symbol);
    }

    /// Anyone can claim FAUCET_AMOUNT once per FAUCET_COOLDOWN seconds. Testnet only.
    pub fn faucet(env: Env, to: Address) -> Result<i128, TokenError> {
        to.require_auth();
        let k = Key::LastFaucet(to.clone());
        let now = env.ledger().timestamp();
        if let Some(last) = env.storage().temporary().get::<_, u64>(&k) {
            if now < last + FAUCET_COOLDOWN {
                return Err(TokenError::FaucetCooldown);
            }
        }
        env.storage().temporary().set(&k, &now);
        env.storage()
            .temporary()
            .extend_ttl(&k, DAY_LEDGERS, DAY_LEDGERS);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        mint_to(&env, &to, FAUCET_AMOUNT)?;
        Ok(FAUCET_AMOUNT)
    }

    pub fn mint(env: Env, to: Address, amount: i128) -> Result<(), TokenError> {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        nonneg(amount)?;
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        mint_to(&env, &to, amount)
    }

    // ---------------- SEP-41 ----------------

    pub fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        allowance_of(&env, &from, &spender)
    }

    pub fn approve(
        env: Env,
        from: Address,
        spender: Address,
        amount: i128,
        expiration_ledger: u32,
    ) -> Result<(), TokenError> {
        from.require_auth();
        nonneg(amount)?;
        if amount > 0 && expiration_ledger < env.ledger().sequence() {
            return Err(TokenError::BadExpiration);
        }
        let k = Key::Allow(from.clone(), spender.clone());
        env.storage().temporary().set(
            &k,
            &AllowanceValue {
                amount,
                expiration_ledger,
            },
        );
        if amount > 0 {
            let live = expiration_ledger.saturating_sub(env.ledger().sequence());
            env.storage().temporary().extend_ttl(&k, live, live);
        }
        Approve {
            from,
            spender,
            amount,
            expiration_ledger,
        }
        .publish(&env);
        Ok(())
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        bal(&env, &id)
    }

    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) -> Result<(), TokenError> {
        from.require_auth();
        nonneg(amount)?;
        move_bal(&env, &from, &to, amount)?;
        Transfer { from, to, amount }.publish(&env);
        Ok(())
    }

    pub fn transfer_from(
        env: Env,
        spender: Address,
        from: Address,
        to: Address,
        amount: i128,
    ) -> Result<(), TokenError> {
        spender.require_auth();
        nonneg(amount)?;
        spend_allowance(&env, &from, &spender, amount)?;
        move_bal(&env, &from, &to, amount)?;
        Transfer { from, to, amount }.publish(&env);
        Ok(())
    }

    pub fn burn(env: Env, from: Address, amount: i128) -> Result<(), TokenError> {
        from.require_auth();
        nonneg(amount)?;
        let b = bal(&env, &from);
        if b < amount {
            return Err(TokenError::InsufficientBalance);
        }
        set_bal(&env, &from, b - amount);
        Burn { from, amount }.publish(&env);
        Ok(())
    }

    pub fn burn_from(
        env: Env,
        spender: Address,
        from: Address,
        amount: i128,
    ) -> Result<(), TokenError> {
        spender.require_auth();
        nonneg(amount)?;
        spend_allowance(&env, &from, &spender, amount)?;
        let b = bal(&env, &from);
        if b < amount {
            return Err(TokenError::InsufficientBalance);
        }
        set_bal(&env, &from, b - amount);
        Burn { from, amount }.publish(&env);
        Ok(())
    }

    pub fn decimals(_env: Env) -> u32 {
        7
    }

    pub fn name(env: Env) -> String {
        env.storage().instance().get(&Key::Name).unwrap()
    }

    pub fn symbol(env: Env) -> String {
        env.storage().instance().get(&Key::Symbol).unwrap()
    }
}

#[cfg(test)]
mod test {
    extern crate std;
    use super::*;
    use soroban_sdk::testutils::{Address as _, Ledger};

    fn setup() -> (Env, TestTokenClient<'static>, Address) {
        let env = Env::default();
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let id = env.register(
            TestToken,
            (
                admin.clone(),
                String::from_str(&env, "Test USD"),
                String::from_str(&env, "tUSD"),
            ),
        );
        (env.clone(), TestTokenClient::new(&env, &id), admin)
    }

    #[test]
    fn faucet_cooldown() {
        let (env, t, _) = setup();
        let u = Address::generate(&env);
        assert_eq!(t.faucet(&u), FAUCET_AMOUNT);
        assert_eq!(t.try_faucet(&u), Err(Ok(TokenError::FaucetCooldown)));
        env.ledger().with_mut(|l| l.timestamp += FAUCET_COOLDOWN);
        t.faucet(&u);
        assert_eq!(t.balance(&u), 2 * FAUCET_AMOUNT);
    }

    #[test]
    fn transfer_allowance_burn() {
        let (env, t, _) = setup();
        let (a, b, s) = (
            Address::generate(&env),
            Address::generate(&env),
            Address::generate(&env),
        );
        t.mint(&a, &100);
        t.transfer(&a, &b, &40);
        assert_eq!((t.balance(&a), t.balance(&b)), (60, 40));
        assert_eq!(
            t.try_transfer(&a, &b, &61),
            Err(Ok(TokenError::InsufficientBalance))
        );
        assert_eq!(
            t.try_transfer(&a, &b, &-1),
            Err(Ok(TokenError::NegativeAmount))
        );
        t.approve(&a, &s, &30, &1000);
        assert_eq!(t.allowance(&a, &s), 30);
        t.transfer_from(&s, &a, &b, &20);
        assert_eq!(
            t.try_transfer_from(&s, &a, &b, &11),
            Err(Ok(TokenError::InsufficientAllowance))
        );
        t.burn(&b, &10);
        assert_eq!(t.balance(&b), 50);
        assert_eq!(t.decimals(), 7);
        assert_eq!(t.symbol(), String::from_str(&env, "tUSD"));
    }
}
