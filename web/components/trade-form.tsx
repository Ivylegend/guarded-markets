"use client";

import { useEffect, useState } from "react";
import { CFG, invoke, Market, quoteBuy, quoteSell, sellAllGross, sv } from "@/lib/soroban";
import { probYes, tok, toUnits, TOKEN_DECIMALS } from "@/lib/format";
import { useBalance, usePosition, refreshAfterTx } from "@/lib/hooks";
import { useWallet } from "./wallet";
import { useTxLog } from "./txlog";

const SLIPPAGE_BPS = 100n; // 1%
const PRESETS = [10, 25, 100];

export function TradeForm({
  m,
  initialYes = true,
  onDone,
}: {
  m: Market;
  initialYes?: boolean;
  onDone?: () => void;
}) {
  const { address, sign, connect } = useWallet();
  const { push } = useTxLog();
  const { data: pos } = usePosition(m.id, address);
  const { data: bal } = useBalance(address);
  const [mode, setMode] = useState<"buy" | "sell">("buy");
  const [yes, setYes] = useState(initialYes);
  const [amount, setAmount] = useState("");
  const [quote, setQuote] = useState<bigint | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [qErr, setQErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => setYes(initialYes), [initialYes]);

  const units = toUnits(amount, TOKEN_DECIMALS);
  const owned = yes ? pos?.yes ?? 0n : pos?.no ?? 0n;
  const p = probYes(m.pool_yes, m.pool_no);
  const sidePrice = yes ? p : 1 - p;

  useEffect(() => {
    setQuote(null);
    setQErr(null);
    if (!units || units <= 0n) return;
    setQuoting(true);
    const t = setTimeout(async () => {
      try {
        const q = mode === "buy" ? await quoteBuy(m.id, yes, units) : await quoteSell(m.id, yes, units);
        setQuote(q);
      } catch (e) {
        setQErr(String((e as Error)?.message ?? e).includes("#14") ? "That's more than the pool can pay out" : "Couldn't get a price. Try again.");
      } finally {
        setQuoting(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [units, mode, yes, m.id, m.pool_yes, m.pool_no]);

  const fee = units ? (units * BigInt(m.params.fee_bps) + 9999n) / 10000n : 0n;
  const overBalance = mode === "buy" && bal !== undefined && units !== null && units > bal;
  const sellTooMuch = mode === "sell" && quote !== null && quote > owned;

  const max = () => {
    if (mode === "buy") {
      if (bal !== undefined) setAmount((Number(bal) / 1e7).toFixed(2));
      return;
    }
    const [rs, ro] = yes ? [m.pool_yes, m.pool_no] : [m.pool_no, m.pool_yes];
    const gross = sellAllGross(rs, ro, owned);
    setAmount(gross > 0n ? (Number(gross) / 1e7).toFixed(7).replace(/\.?0+$/, "") : "");
  };

  const submit = async () => {
    if (!address) return connect();
    if (!units || quote === null) return;
    setBusy(true);
    try {
      if (mode === "buy") {
        const minOut = (quote * (10000n - SLIPPAGE_BPS)) / 10000n;
        const r = await invoke(address, sign, CFG.market, "buy", sv.addr(address), sv.u32(m.id), sv.bool(yes), sv.i128(units), sv.i128(minOut));
        push({ label: `Bought ${tok(r.returnValue as bigint)} ${yes ? "Yes" : "No"} shares for $${tok(units)}`, hash: r.hash });
      } else {
        let maxIn = (quote * (10000n + SLIPPAGE_BPS)) / 10000n;
        if (maxIn > owned) maxIn = owned;
        const r = await invoke(address, sign, CFG.market, "sell", sv.addr(address), sv.u32(m.id), sv.bool(yes), sv.i128(units), sv.i128(maxIn));
        push({ label: `Sold ${tok(r.returnValue as bigint)} ${yes ? "Yes" : "No"} shares for $${tok(units - fee)}`, hash: r.hash });
      }
      setAmount("");
      refreshAfterTx(address);
      onDone?.();
    } catch (e) {
      push({ label: mode === "buy" ? "Buy didn't go through" : "Sell didn't go through", error: String((e as Error)?.message ?? e) });
    } finally {
      setBusy(false);
    }
  };

  const toWin = mode === "buy" && quote !== null ? quote : null;
  const avg = mode === "buy" && quote && units ? Number(units) / Number(quote) : null;

  let cta = `${mode === "buy" ? "Buy" : "Sell"} ${yes ? "Yes" : "No"}`;
  if (!address) cta = "Connect wallet to trade";
  else if (busy) cta = "Confirm in your wallet…";
  else if (overBalance) cta = "Not enough test dollars";
  else if (sellTooMuch) cta = "You don't have that many shares";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between border-b border-line">
        <div className="flex gap-5">
          {(["buy", "sell"] as const).map((x) => (
            <button
              key={x}
              onClick={() => {
                setMode(x);
                setAmount("");
              }}
              className={`-mb-px border-b-2 pb-2.5 text-sm font-semibold capitalize transition-colors ${
                mode === x ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink"
              }`}
            >
              {x}
            </button>
          ))}
        </div>
        {address && (
          <span className="num pb-2.5 text-xs text-muted">
            {mode === "buy" ? `Cash $${bal === undefined ? "…" : tok(bal)}` : `You own ${tok(owned)} ${yes ? "Yes" : "No"}`}
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          onClick={() => setYes(true)}
          className={`num rounded-xl py-3 text-[15px] font-semibold transition-all ${
            yes ? "bg-yes text-white shadow-[0_6px_20px_-8px_var(--yes)] dark:text-bg" : "bg-raised text-muted hover:text-ink"
          }`}
        >
          Yes {(p * 100).toFixed(1)}¢
        </button>
        <button
          onClick={() => setYes(false)}
          className={`num rounded-xl py-3 text-[15px] font-semibold transition-all ${
            !yes ? "bg-no text-white shadow-[0_6px_20px_-8px_var(--no)] dark:text-bg" : "bg-raised text-muted hover:text-ink"
          }`}
        >
          No {((1 - p) * 100).toFixed(1)}¢
        </button>
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between text-sm">
          <span className="font-medium">{mode === "buy" ? "Amount" : "Cash out (before fee)"}</span>
          <button onClick={max} className="text-xs font-semibold text-accent hover:underline">
            Max
          </button>
        </div>
        <div className="relative">
          <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-xl font-semibold text-faint">$</span>
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
            placeholder="0"
            inputMode="decimal"
            aria-label="Amount in test dollars"
            className="field pl-8 text-right text-2xl font-semibold"
          />
        </div>
        {mode === "buy" && (
          <div className="mt-2 flex gap-1.5">
            {PRESETS.map((v) => (
              <button
                key={v}
                onClick={() => setAmount(String((Number(amount) || 0) + v))}
                className="num flex-1 rounded-lg bg-raised py-1.5 text-xs font-semibold text-muted transition-colors hover:text-ink"
              >
                +${v}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-1.5 rounded-xl bg-raised/60 p-3 text-sm">
        {mode === "buy" ? (
          <>
            <Row k="Avg price" v={avg ? `${(avg * 100).toFixed(1)}¢` : `${(sidePrice * 100).toFixed(1)}¢`} loading={quoting} />
            <Row k="Shares" v={quote !== null ? tok(quote) : "0"} loading={quoting} />
            <div className="flex items-baseline justify-between pt-1">
              <span className="text-muted">To win</span>
              <span className={`num text-lg font-semibold text-yes ${quoting ? "opacity-40" : ""}`}>
                ${toWin !== null ? tok(toWin) : "0"}
                {toWin !== null && units ? (
                  <span className="ml-1.5 text-xs font-medium text-muted">
                    {(((Number(toWin) - Number(units)) / Number(units)) * 100).toFixed(0)}% return
                  </span>
                ) : null}
              </span>
            </div>
          </>
        ) : (
          <>
            <Row k="Shares sold" v={quote !== null ? tok(quote) : "0"} loading={quoting} />
            <Row k="You receive" v={units ? `$${tok(units - fee)}` : "$0"} />
          </>
        )}
        <Row k={`Fee (${m.params.fee_bps / 100}%)`} v={`$${tok(fee)}`} />
      </div>

      {qErr && <p className="text-sm text-no">{qErr}</p>}

      <button
        className={`w-full rounded-xl py-3 text-[15px] font-semibold transition-all active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 ${
          !address ? "bg-accent text-on-accent hover:bg-accent-hover" : yes ? "bg-yes text-white dark:text-bg" : "bg-no text-white dark:text-bg"
        }`}
        disabled={!!address && (busy || quote === null || quoting || overBalance || sellTooMuch)}
        onClick={submit}
      >
        {cta}
      </button>
      <p className="text-center text-xs text-faint">Each winning share pays $1. Price protected to 1% slippage.</p>
    </div>
  );
}

function Row({ k, v, loading }: { k: string; v: string; loading?: boolean }) {
  return (
    <div className="flex justify-between">
      <span className="text-muted">{k}</span>
      <span className={`num font-medium transition-opacity ${loading ? "opacity-40" : ""}`}>{v}</span>
    </div>
  );
}
