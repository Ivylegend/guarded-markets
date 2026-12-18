import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  nativeToScVal,
  rpc,
  scValToNative,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";

export const CFG = {
  rpcUrl: process.env.NEXT_PUBLIC_RPC_URL ?? "https://soroban-testnet.stellar.org",
  passphrase: process.env.NEXT_PUBLIC_NETWORK_PASSPHRASE ?? "Test SDF Network ; September 2015",
  market: process.env.NEXT_PUBLIC_MARKET_ID ?? "",
  guard: process.env.NEXT_PUBLIC_GUARD_ID ?? "",
  token: process.env.NEXT_PUBLIC_TOKEN_ID ?? "",
  readAccount: process.env.NEXT_PUBLIC_READ_ACCOUNT ?? "",
  reflector: process.env.NEXT_PUBLIC_REFLECTOR_ID ?? "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
  redstone: process.env.NEXT_PUBLIC_REDSTONE_ID ?? "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3",
  explorer: "https://stellar.expert/explorer/testnet",
};

export const server = new rpc.Server(CFG.rpcUrl);

// ---------- types mirrored from contracts ----------

export type OracleSource = ["Reflector", string, string] | ["RedStone", string, string];

export enum Status {
  Open = 0,
  Resolved = 1,
  Refunding = 2,
}

export interface MarketParams {
  question: string;
  sources: OracleSource[];
  strike: bigint;
  expiry: bigint;
  collateral: string;
  fee_bps: number;
  max_age_secs: bigint;
  max_spread_bps: number;
  refund_delay: bigint;
  liquidity: bigint;
}

export interface Market {
  id: number;
  params: MarketParams;
  creator: string;
  status: Status;
  outcome_yes: boolean;
  resolved_price: bigint;
  pool_yes: bigint;
  pool_no: bigint;
  sets: bigint;
  fees: bigint;
  locked: bigint;
  lp_withdrawn: boolean;
  volume: bigint;
  guard: string;
}

export interface Position {
  yes: bigint;
  no: bigint;
}

export enum ReadingStatus {
  Ok = 0,
  Unavailable = 1,
  Invalid = 2,
  Stale = 3,
  Future = 4,
  TooEarly = 5,
}

export interface Reading {
  price: bigint;
  timestamp: bigint;
  status: ReadingStatus;
}

export interface GuardedPrice {
  median: bigint;
  min: bigint;
  max: bigint;
  spread_bps: number;
  oldest_timestamp: bigint;
  sources: number;
}

export const GUARD_ERRORS: Record<number, string> = {
  0: "Guard call failed",
  1: "No sources",
  2: "Too many sources",
  3: "Source unavailable",
  4: "Invalid price",
  5: "Stale price",
  6: "Future timestamp",
  7: "Price observed before expiry",
  8: "Sources diverge",
  9: "Overflow",
};

export const MARKET_ERRORS: Record<number, string> = {
  1: "Already initialized",
  2: "Not initialized",
  3: "Market is paused",
  4: "Market not found",
  5: "Invalid parameters",
  6: "Invalid amount",
  7: "Market has expired",
  8: "Market has not expired yet",
  9: "Market is not open",
  10: "Refund window not open yet",
  11: "Resolve window closed — cancel into refunds",
  12: "Price moved (slippage)",
  13: "Not enough shares",
  14: "Not enough pool liquidity",
  15: "Nothing to claim",
  16: "Market not settled",
  17: "Overflow",
  18: "Already withdrawn",
  19: "No pending admin",
};

// ---------- scval helpers ----------

export const sv = {
  u32: (n: number) => nativeToScVal(n, { type: "u32" }),
  u64: (n: bigint | number) => nativeToScVal(BigInt(n), { type: "u64" }),
  i128: (n: bigint) => nativeToScVal(n, { type: "i128" }),
  bool: (b: boolean) => xdr.ScVal.scvBool(b),
  addr: (a: string) => new Address(a).toScVal(),
  source: (s: OracleSource) =>
    xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol(s[0]),
      new Address(s[1]).toScVal(),
      s[0] === "Reflector" ? xdr.ScVal.scvSymbol(s[2]) : xdr.ScVal.scvString(s[2]),
    ]),
  guardCfg: (maxAge: bigint, maxSpreadBps: number, minTs: bigint) =>
    xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("max_age_secs"), val: sv.u64(maxAge) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("max_spread_bps"), val: sv.u32(maxSpreadBps) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("min_timestamp"), val: sv.u64(minTs) }),
    ]),
};

export class ContractError extends Error {
  constructor(public code: number | null, message: string) {
    super(message);
  }
}

function contractCode(msg: string): number | null {
  const m = /Error\(Contract, #(\d+)\)/.exec(msg);
  return m ? Number(m[1]) : null;
}

// ---------- reads (simulation, no wallet needed) ----------

export async function view<T>(contractId: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
  // Simulation doesn't check the sequence number, so skip the getAccount round trip.
  const account = new Account(CFG.readAccount, "0");
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: CFG.passphrase })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new ContractError(contractCode(sim.error), sim.error);
  }
  return scValToNative(sim.result!.retval) as T;
}

export async function getMarkets(): Promise<Market[]> {
  const n = await view<number>(CFG.market, "market_count");
  const ids = Array.from({ length: n }, (_, i) => i);
  const ms = await Promise.all(ids.map((i) => getMarket(i)));
  return ms;
}

export async function getMarket(id: number): Promise<Market> {
  const m = await view<Market>(CFG.market, "get_market", sv.u32(id));
  return { ...m, id: Number(m.id), status: Number(m.status) as Status };
}

export async function getPosition(id: number, user: string): Promise<Position> {
  return view<Position>(CFG.market, "get_position", sv.u32(id), sv.addr(user));
}

export async function tokenBalance(user: string): Promise<bigint> {
  return view<bigint>(CFG.token, "balance", sv.addr(user));
}

export async function guardReadings(m: Market, minTs: bigint): Promise<Reading[]> {
  const sources = xdr.ScVal.scvVec(m.params.sources.map(sv.source));
  const r = await view<Reading[]>(
    CFG.guard,
    "readings",
    sources,
    sv.guardCfg(m.params.max_age_secs, m.params.max_spread_bps, minTs),
  );
  return r.map((x) => ({ ...x, status: Number(x.status) as ReadingStatus }));
}

export async function guardCheck(
  m: Market,
  minTs: bigint,
): Promise<{ ok: true; price: GuardedPrice } | { ok: false; code: number }> {
  const sources = xdr.ScVal.scvVec(m.params.sources.map(sv.source));
  try {
    const price = await view<GuardedPrice>(
      CFG.guard,
      "check",
      sources,
      sv.guardCfg(m.params.max_age_secs, m.params.max_spread_bps, minTs),
    );
    return { ok: true, price };
  } catch (e) {
    if (e instanceof ContractError && e.code !== null) return { ok: false, code: e.code };
    throw e;
  }
}

export async function quoteBuy(id: number, yes: boolean, amount: bigint): Promise<bigint> {
  return view<bigint>(CFG.market, "quote_buy", sv.u32(id), sv.bool(yes), sv.i128(amount));
}

export async function quoteSell(id: number, yes: boolean, out: bigint): Promise<bigint> {
  return view<bigint>(CFG.market, "quote_sell", sv.u32(id), sv.bool(yes), sv.i128(out));
}

// ---------- writes (signed by the connected wallet) ----------

export type Signer = (txXdr: string) => Promise<string>;

export interface TxResult {
  hash: string;
  returnValue: unknown;
}

export async function invoke(
  source: string,
  sign: Signer,
  contractId: string,
  method: string,
  ...args: xdr.ScVal[]
): Promise<TxResult> {
  const account = await server.getAccount(source);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: CFG.passphrase })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(120)
    .build();
  let prepared;
  try {
    prepared = await server.prepareTransaction(tx);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const code = contractCode(msg);
    throw new ContractError(code, code !== null && contractId === CFG.market ? MARKET_ERRORS[code] ?? msg : msg);
  }
  const signed = await sign(prepared.toXDR());
  const sent = await server.sendTransaction(TransactionBuilder.fromXDR(signed, CFG.passphrase));
  if (sent.status === "ERROR") {
    throw new ContractError(null, `Submit failed (${sent.hash})`);
  }
  const final = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new ContractError(null, `Transaction ${final.status} (${sent.hash})`);
  }
  const rv = final.returnValue ? scValToNative(final.returnValue) : null;
  return { hash: sent.hash, returnValue: rv };
}

// ---------- AMM math mirrored from the contract (for "sell all" quotes) ----------

/** Max gross collateral obtainable by selling `shares` of a side (fee not deducted). */
export function sellAllGross(rSell: bigint, rOther: bigint, shares: bigint): bigint {
  // Binary search r such that shares_in(r) <= shares, using the contract's exact rounding.
  const sharesIn = (r: bigint) => {
    const k = rSell * rOther;
    const o1 = rOther - r;
    const s1 = (k + o1 - 1n) / o1;
    return s1 - rSell + r;
  };
  let lo = 0n;
  let hi = rOther - 1n;
  while (lo < hi) {
    const mid = (lo + hi + 1n) / 2n;
    if (sharesIn(mid) <= shares) lo = mid;
    else hi = mid - 1n;
  }
  return lo;
}

// ---------- admin ----------

/** Assets that both Reflector and RedStone serve on testnet (see docs/ORACLES.md). */
export const GUARDED_ASSETS = ["XLM", "BTC", "ETH", "USDC"] as const;

export function sourcesFor(asset: string): OracleSource[] {
  return [
    ["Reflector", CFG.reflector, asset],
    ["RedStone", CFG.redstone, asset],
  ];
}

export interface AdminInfo {
  admin: string;
  pending: string | null;
  guard: string;
  paused: boolean;
}

export async function adminInfo(): Promise<AdminInfo> {
  const [admin, pending, guard, paused] = await Promise.all([
    view<string>(CFG.market, "admin"),
    view<string | null>(CFG.market, "pending_admin"),
    view<string>(CFG.market, "guard"),
    view<boolean>(CFG.market, "paused"),
  ]);
  return { admin, pending: pending ?? null, guard, paused };
}

/** Guarded median for an arbitrary source list right now (min_timestamp = 0). */
export async function currentMedian(sources: OracleSource[], maxAge: bigint, maxSpreadBps: number) {
  const fake = { params: { sources, max_age_secs: maxAge, max_spread_bps: maxSpreadBps } } as unknown as Market;
  return guardCheck(fake, 0n);
}

/** MarketParams as an ScMap. Soroban struct keys must be sorted. */
export function marketParamsScVal(p: MarketParams): xdr.ScVal {
  const e = (k: string, v: xdr.ScVal) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: v });
  return xdr.ScVal.scvMap([
    e("collateral", sv.addr(p.collateral)),
    e("expiry", sv.u64(p.expiry)),
    e("fee_bps", sv.u32(p.fee_bps)),
    e("liquidity", sv.i128(p.liquidity)),
    e("max_age_secs", sv.u64(p.max_age_secs)),
    e("max_spread_bps", sv.u32(p.max_spread_bps)),
    e("question", xdr.ScVal.scvString(p.question)),
    e("refund_delay", sv.u64(p.refund_delay)),
    e("sources", xdr.ScVal.scvVec(p.sources.map(sv.source))),
    e("strike", sv.i128(p.strike)),
  ]);
}

// ---------- Reflector price history (for charts) ----------

export interface PricePoint {
  t: number; // unix seconds
  p: number; // USD
}

const reflAsset = (asset: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(asset)]);
const toPoint = (d: { price: bigint; timestamp: bigint }): PricePoint => ({
  t: Number(d.timestamp),
  p: Number(d.price) / 1e14,
});

/** Last ~100 min at Reflector's 5-minute resolution (the contract returns at most ~21 records). */
export async function recentPrices(asset: string): Promise<PricePoint[]> {
  const r = await view<{ price: bigint; timestamp: bigint }[] | null>(
    CFG.reflector,
    "prices",
    reflAsset(asset),
    sv.u32(20),
  );
  return (r ?? []).map(toPoint).sort((a, b) => a.t - b.t);
}

async function priceAt(asset: string, ts: number): Promise<PricePoint | null> {
  const r = await view<{ price: bigint; timestamp: bigint } | null>(CFG.reflector, "price", reflAsset(asset), sv.u64(ts));
  return r ? toPoint(r) : null;
}

/** 24h history: hourly points from `price(asset, ts)` plus the recent 5-minute series. */
export async function dayHistory(asset: string): Promise<PricePoint[]> {
  const now = Math.floor(Date.now() / 1000);
  const hour = Math.floor(now / 3600) * 3600;
  const hours = Array.from({ length: 23 }, (_, i) => hour - (23 - i) * 3600);
  const out: PricePoint[] = [];
  // small concurrency limit to be gentle with the public RPC
  for (let i = 0; i < hours.length; i += 6) {
    const batch = await Promise.all(hours.slice(i, i + 6).map((h) => priceAt(asset, h).catch(() => null)));
    for (const b of batch) if (b) out.push(b);
  }
  const recent = await recentPrices(asset).catch(() => []);
  const seen = new Set(out.map((x) => x.t));
  for (const r of recent) if (!seen.has(r.t)) out.push(r);
  return out.sort((a, b) => a.t - b.t);
}

export interface AssetQuote {
  asset: string;
  ok: boolean;
  median: number | null;
  spreadBps: number | null;
  readings: { source: string; price: number | null; ageSecs: number | null; ok: boolean }[];
  reason: string | null;
}

/** Live guarded price for an asset (current prices, no expiry bound). */
export async function assetQuote(asset: string, maxAge = 3600n, maxSpreadBps = 150): Promise<AssetQuote> {
  const sources = sourcesFor(asset);
  const fake = { params: { sources, max_age_secs: maxAge, max_spread_bps: maxSpreadBps } } as unknown as Market;
  const [readings, check] = await Promise.all([guardReadings(fake, 0n), guardCheck(fake, 0n)]);
  const now = Math.floor(Date.now() / 1000);
  return {
    asset,
    ok: check.ok,
    median: check.ok ? Number(check.price.median) / 1e14 : null,
    spreadBps: check.ok ? check.price.spread_bps : null,
    reason: check.ok ? null : GUARD_ERRORS[check.code] ?? `error ${check.code}`,
    readings: readings.map((r, i) => ({
      source: sources[i][0],
      price: r.price > 0n ? Number(r.price) / 1e14 : null,
      ageSecs: r.timestamp > 0n ? now - Number(r.timestamp) : null,
      ok: r.status === ReadingStatus.Ok,
    })),
  };
}

/** Best display price: the guarded median, else the mean of the fresh readings. */
export function spotOf(q: AssetQuote | undefined): number | null {
  if (!q) return null;
  if (q.median !== null) return q.median;
  const fresh = q.readings.filter((r) => r.ok && r.price !== null);
  return fresh.length ? fresh.reduce((s, r) => s + (r.price as number), 0) / fresh.length : null;
}
