"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Market, Status, spotOf } from "@/lib/soroban";
import { probYes } from "@/lib/format";
import { useHistory, useQuote } from "@/lib/hooks";
import { compactUsd, fmtUsd, meta } from "@/lib/assets";
import { AssetGlyph } from "./asset-glyph";
import { PriceChart } from "./price-chart";
import { useQuickTrade } from "./quick-trade";

// ---------- countdown to settlement ----------

export function Countdown({ target, now }: { target: number; now: number }) {
  const left = Math.max(0, target - now);
  const parts = [
    { v: Math.floor(left / 86400), l: "days" },
    { v: Math.floor((left % 86400) / 3600), l: "hours" },
    { v: Math.floor((left % 3600) / 60), l: "minutes" },
    { v: left % 60, l: "seconds" },
  ];
  return (
    <div className="flex gap-2 sm:gap-3" role="timer" aria-label={`${parts[0].v} days ${parts[1].v} hours until settlement`}>
      {parts.map((p, i) => (
        <div key={p.l} className="flex items-start gap-2 sm:gap-3">
          <div className="text-center">
            <div className="num min-w-[2.2ch] rounded-2xl border border-line bg-surface px-3 py-2 text-4xl font-bold tracking-tight sm:text-5xl" style={{ boxShadow: "var(--shadow)" }}>
              {now === 0 ? "––" : String(p.v).padStart(2, "0")}
            </div>
            <div className="mt-1.5 text-xs text-muted">{p.l}</div>
          </div>
          {i < 3 && <div className="pt-3 text-3xl font-bold text-faint sm:pt-4 sm:text-4xl">:</div>}
        </div>
      ))}
    </div>
  );
}

// ---------- animated number ----------

export function CountUp({ value, format }: { value: number; format: (v: number) => string }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const start = performance.now();
    const a = from.current;
    const dur = 900;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      setShown(a + (value - a) * e);
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <span className="num">{format(shown)}</span>;
}

// ---------- live price with flash on change ----------

export function LivePrice({ value, decimals, className = "" }: { value: number; decimals: number; className?: string }) {
  const prev = useRef(value);
  const [flash, setFlash] = useState<"" | "flash-up" | "flash-down">("");
  const [k, setK] = useState(0);
  useEffect(() => {
    if (value !== prev.current) {
      setFlash(value > prev.current ? "flash-up" : "flash-down");
      setK((x) => x + 1);
      prev.current = value;
    }
  }, [value]);
  return (
    <span key={k} className={`num ${flash} ${className}`}>
      {fmtUsd(value, decimals)}
    </span>
  );
}

// ---------- oracle board ----------

function OracleTile({ asset }: { asset: string }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const { data: cachedQ, isLoading: l } = useQuote(asset);
  const q = mounted ? cachedQ : undefined;
  const isLoading = l || !mounted;
  const am = meta(asset);
  if (isLoading && !q) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-3.5">
        <div className="skeleton size-9 rounded-xl" />
        <div className="flex-1 space-y-1.5">
          <div className="skeleton h-4 w-24" />
          <div className="skeleton h-3 w-32" />
        </div>
      </div>
    );
  }
  const lagging = q?.readings.find((r) => !r.ok);
  // Headline: the guarded median when both agree, otherwise the freshest reading we have.
  const shown = spotOf(q);
  const title = q?.readings.map((r) => `${r.source} ${r.price === null ? "no price" : fmtUsd(r.price, am.decimals)}`).join(", ");
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-3.5" style={{ boxShadow: "var(--shadow)" }}>
      <AssetGlyph symbol={asset} size={36} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-sm font-semibold">{am.name}</span>
          {shown !== null ? <LivePrice value={shown} decimals={am.decimals} className="text-[15px] font-semibold" /> : <span className="text-sm text-muted">no price</span>}
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted" title={title}>
          {q?.ok ? (
            <>
              <span className="live-dot" />
              Oracles agree within {((q.spreadBps ?? 0) / 100).toFixed(2)}%
            </>
          ) : (
            <>
              <span className="inline-block size-2 shrink-0 rounded-full bg-warn" />
              {lagging
                ? `${lagging.source} is ${lagging.ageSecs !== null ? Math.round(lagging.ageSecs / 60) + " min" : "too"} behind`
                : q?.reason ?? "Checking oracles"}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function OracleBoard() {
  return (
    <section aria-labelledby="oracles-h" className="space-y-3">
      <div className="flex items-baseline justify-between">
        <h2 id="oracles-h" className="text-lg font-semibold tracking-tight">
          Live prices from the settlement oracles
        </h2>
        <span className="hidden text-sm text-muted sm:inline">Median of Reflector and RedStone, read on-chain</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {["BTC", "ETH", "XLM", "USDC"].map((a) => (
          <OracleTile key={a} asset={a} />
        ))}
      </div>
    </section>
  );
}

// ---------- featured market ----------

export function FeaturedMarket({ m }: { m: Market | undefined }) {
  const { open } = useQuickTrade();
  const asset = m?.params.sources[0][2] ?? null;
  const { data: hist, isLoading } = useHistory(asset);
  const { data: q } = useQuote(asset);

  if (!m) {
    return (
      <div className="card space-y-4 p-5">
        <div className="flex gap-3">
          <div className="skeleton size-11 rounded-xl" />
          <div className="flex-1 space-y-2">
            <div className="skeleton h-5 w-full" />
            <div className="skeleton h-5 w-1/2" />
          </div>
        </div>
        <div className="skeleton h-10 w-40" />
        <div className="skeleton h-[200px] w-full rounded-xl" />
        <div className="grid grid-cols-2 gap-2">
          <div className="skeleton h-11 rounded-xl" />
          <div className="skeleton h-11 rounded-xl" />
        </div>
      </div>
    );
  }

  const am = meta(asset!);
  const p = probYes(m.pool_yes, m.pool_no);
  const strike = Number(m.params.strike) / 1e14;
  return (
    <div className="card relative overflow-hidden p-5">
      <div className="flex items-start gap-3">
        <AssetGlyph symbol={asset!} size={44} />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-accent">Most traded market</div>
          <Link href={`/market/${m.id}`} className="text-lg font-semibold leading-snug hover:underline">
            {m.params.question}
          </Link>
        </div>
      </div>
      <div className="mt-4 flex items-end justify-between gap-4">
        <div>
          <div className="num text-4xl font-bold tracking-tight">{(p * 100).toFixed(0)}% chance</div>
          <div className="num mt-1 text-sm text-muted">{compactUsd(Number(m.volume) / 1e7)} traded</div>
        </div>
        <div className="text-right text-sm">
          <div className="text-muted">{am.name} now</div>
          {spotOf(q) !== null ? <LivePrice value={spotOf(q)!} decimals={am.decimals} className="text-lg font-semibold" /> : <span className="skeleton ml-auto mt-1 block h-6 w-20" />}
        </div>
      </div>
      <div className="mt-3">
        <PriceChart points={hist} strike={strike} decimals={am.decimals} height={200} loading={isLoading && !hist} />
      </div>
      <p className="mt-1 text-xs text-muted">
        Dashed line is the strike, {fmtUsd(strike, am.decimals)}. Price history from Reflector.
      </p>
      {m.status === Status.Open && (
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button className="btn-yes num py-3 text-[15px]" onClick={() => open(m.id, true)}>
            Buy Yes {(p * 100).toFixed(0)}¢
          </button>
          <button className="btn-no num py-3 text-[15px]" onClick={() => open(m.id, false)}>
            Buy No {((1 - p) * 100).toFixed(0)}¢
          </button>
        </div>
      )}
    </div>
  );
}

// ---------- how settlement works (a real sequence) ----------

export function HowItWorks() {
  const steps = [
    {
      t: "Pick a side",
      d: "Each share costs between 1¢ and 99¢, and the price is the crowd's odds. A winning share pays $1.",
    },
    {
      t: "Trade until midnight",
      d: "Buy more or cash out whenever you like before the market closes. Prices move as people trade.",
    },
    {
      t: "Two oracles settle it",
      d: "After close, the contract reads Reflector and RedStone. If either is stale or they disagree, it waits. If they never agree, everyone is refunded.",
    },
  ];
  return (
    <section id="how" aria-labelledby="how-h" className="scroll-mt-24 space-y-3">
      <h2 id="how-h" className="text-lg font-semibold tracking-tight">
        How a market settles
      </h2>
      <ol className="grid gap-3 md:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.t} className="rounded-2xl border border-line bg-surface p-4">
            <div className="flex items-center gap-2.5">
              <span className="num grid size-7 place-items-center rounded-full bg-accent-soft text-sm font-bold text-accent">{i + 1}</span>
              <span className="font-semibold">{s.t}</span>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-muted">{s.d}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
