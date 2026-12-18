export const TOKEN_DECIMALS = 7;
export const PRICE_DECIMALS = 14;

export function fromUnits(v: bigint, decimals: number, maxFrac = 2): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const whole = a / base;
  let frac = (a % base).toString().padStart(decimals, "0").slice(0, maxFrac);
  frac = frac.replace(/0+$/, "");
  const w = whole.toLocaleString("en-US");
  return `${neg ? "-" : ""}${w}${frac ? "." + frac : ""}`;
}

export function toUnits(s: string, decimals: number): bigint | null {
  const t = s.trim();
  if (!/^\d*(\.\d*)?$/.test(t) || t === "" || t === ".") return null;
  const [w, f = ""] = t.split(".");
  if (f.length > decimals) return null;
  return BigInt(w || "0") * 10n ** BigInt(decimals) + BigInt((f + "0".repeat(decimals)).slice(0, decimals) || "0");
}

export const usd = (p: bigint, frac = 5) => "$" + fromUnits(p, PRICE_DECIMALS, frac);
export const tok = (v: bigint, frac = 2) => fromUnits(v, TOKEN_DECIMALS, frac);

export function probYes(poolYes: bigint, poolNo: bigint): number {
  const t = poolYes + poolNo;
  if (t === 0n) return 0.5;
  return Number((poolNo * 10000n) / t) / 10000;
}

export function countdown(secs: number): string {
  if (secs <= 0) return "expired";
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  return `${m}m ${s}s`;
}

export function ago(ts: number, now: number): string {
  const d = now - ts;
  if (d < 0) return `in ${-d}s`;
  if (d < 90) return `${d}s ago`;
  if (d < 5400) return `${Math.round(d / 60)}m ago`;
  return `${(d / 3600).toFixed(1)}h ago`;
}

export const short = (a: string) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
