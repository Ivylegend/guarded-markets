"use client";

import { useMemo, useState } from "react";
import { CFG, Market, Status } from "@/lib/soroban";
import { probYes } from "@/lib/format";
import { useMarkets } from "@/lib/hooks";
import { compactUsd, meta } from "@/lib/assets";
import { useNow } from "@/components/use-now";
import { MarketCard, MarketCardSkeleton } from "@/components/market-card";
import { Countdown, CountUp, FeaturedMarket, HowItWorks, OracleBoard } from "@/components/home-parts";

const NYE = Date.UTC(2026, 11, 31, 23, 0, 0) / 1000; // midnight New Year's Eve, UTC+1
const CATEGORIES = ["All", "Bitcoin", "Ethereum", "Stellar", "Stablecoins"] as const;
const SORTS = {
  trending: { label: "Trending", fn: (a: Market, b: Market) => Number(b.volume - a.volume) },
  close: {
    label: "Closest calls",
    fn: (a: Market, b: Market) => Math.abs(probYes(a.pool_yes, a.pool_no) - 0.5) - Math.abs(probYes(b.pool_yes, b.pool_no) - 0.5),
  },
  longshot: { label: "Long shots", fn: (a: Market, b: Market) => Math.min(probYes(a.pool_yes, a.pool_no), 1 - probYes(a.pool_yes, a.pool_no)) - Math.min(probYes(b.pool_yes, b.pool_no), 1 - probYes(b.pool_yes, b.pool_no)) },
  newest: { label: "Newest", fn: (a: Market, b: Market) => b.id - a.id },
} as const;
type SortKey = keyof typeof SORTS;

export default function Home() {
  const now = useNow();
  const { data: cached, error, isLoading: loadingRaw } = useMarkets();
  // The persistent cache exists only in the browser: hold it back until mount so SSR and first paint match.
  const markets = now === 0 ? undefined : cached;
  const isLoading = loadingRaw || now === 0;
  const [cat, setCat] = useState<(typeof CATEGORIES)[number]>("All");
  const [sort, setSort] = useState<SortKey>("trending");
  const [q, setQ] = useState("");

  const open = useMemo(() => (markets ?? []).filter((m) => m.status === Status.Open), [markets]);
  const featured = useMemo(() => [...open].sort(SORTS.trending.fn)[0], [open]);
  const stats = useMemo(() => {
    const all = markets ?? [];
    return {
      volume: all.reduce((s, m) => s + Number(m.volume), 0) / 1e7,
      locked: all.reduce((s, m) => s + Number(m.locked), 0) / 1e7,
      open: open.length,
    };
  }, [markets, open]);
  const target = useMemo(() => {
    const future = open.map((m) => Number(m.params.expiry)).filter((e) => e > now);
    return future.length ? Math.max(...future) : NYE;
  }, [open, now]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { All: markets?.length ?? 0 };
    for (const m of markets ?? []) {
      const k = meta(m.params.sources[0][2]).category;
      c[k] = (c[k] ?? 0) + 1;
    }
    return c;
  }, [markets]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (markets ?? [])
      .filter((m) => cat === "All" || meta(m.params.sources[0][2]).category === cat)
      .filter((m) => !needle || m.params.question.toLowerCase().includes(needle) || meta(m.params.sources[0][2]).name.toLowerCase().includes(needle))
      .sort((a, b) => (a.status === Status.Open ? 0 : 1) - (b.status === Status.Open ? 0 : 1) || SORTS[sort].fn(a, b));
  }, [markets, cat, sort, q]);

  return (
    <div className="space-y-12">
      {/* ---------------- hero ---------------- */}
      <section className="grid items-center gap-8 pt-2 lg:grid-cols-[1.05fr_1fr] lg:gap-10">
        <div className="rise space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-sm text-muted">
            <span className="live-dot" />
            Markets are live on Stellar testnet
          </div>
          <h1 className="text-[2.6rem] font-bold leading-[1.02] tracking-[-0.035em] sm:text-6xl" style={{ fontStretch: "92%" }}>
            Where will crypto close the year?
          </h1>
          <p className="max-w-xl text-lg leading-relaxed text-muted">
            Buy Yes or No on Bitcoin, Ethereum, Stellar and USDC prices at midnight on New Year&apos;s Eve. When the clock
            runs out, two independent oracles settle every market, and they have to agree.
          </p>
          <div className="space-y-2">
            <div className="text-sm font-medium text-muted">Markets close in</div>
            <Countdown target={target} now={now} />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <a href="#markets" className="btn-primary px-5 py-3 text-[15px]">
              Start predicting
            </a>
            <a href="#how" className="btn-ghost px-5 py-3 text-[15px]">
              How settlement works
            </a>
          </div>
          <dl className="flex flex-wrap gap-x-8 gap-y-3 border-t border-line pt-5">
            <Stat label="Traded so far" loading={!markets}>
              <CountUp value={stats.volume} format={(v) => compactUsd(v)} />
            </Stat>
            <Stat label="Open markets" loading={!markets}>
              <CountUp value={stats.open} format={(v) => Math.round(v).toString()} />
            </Stat>
            <Stat label="Cash in play" loading={!markets}>
              <CountUp value={stats.locked} format={(v) => compactUsd(v)} />
            </Stat>
          </dl>
        </div>
        <div className="rise [animation-delay:120ms]">
          <FeaturedMarket m={featured} />
        </div>
      </section>

      {/* ---------------- markets ---------------- */}
      <section id="markets" aria-labelledby="markets-h" className="scroll-mt-20 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <h2 id="markets-h" className="text-2xl font-bold tracking-tight">
            All markets
          </h2>
          <div className="relative sm:w-72">
            <svg viewBox="0 0 24 24" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search markets" aria-label="Search markets" className="field py-2 pl-9 text-sm" />
          </div>
        </div>
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0" role="tablist" aria-label="Category">
            {CATEGORIES.map((c) => (
              <button key={c} role="tab" aria-selected={cat === c} data-active={cat === c} className="chip" onClick={() => setCat(c)}>
                {c}
                {markets && <span className="num text-xs opacity-60">{counts[c] ?? 0}</span>}
              </button>
            ))}
          </div>
          <div className="flex gap-1 self-start overflow-x-auto rounded-xl bg-raised p-1 text-sm" role="tablist" aria-label="Sort">
            {(Object.keys(SORTS) as SortKey[]).map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={sort === k}
                onClick={() => setSort(k)}
                className={`whitespace-nowrap rounded-lg px-3 py-1.5 font-medium transition-colors ${sort === k ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"}`}
              >
                {SORTS[k].label}
              </button>
            ))}
          </div>
        </div>

        {!CFG.market && (
          <div className="card text-warn">No market contract configured. Run ./scripts/deploy.sh to create web/.env.local.</div>
        )}
        {now !== 0 && error && !markets && (
          <div className="card flex items-center justify-between gap-3 text-sm">
            <span>Couldn&apos;t reach Stellar testnet. Check your connection; we&apos;ll keep retrying.</span>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {isLoading && !markets
            ? Array.from({ length: 6 }, (_, i) => <MarketCardSkeleton key={i} />)
            : shown.map((m) => <MarketCard key={m.id} m={m} now={now} />)}
        </div>
        {markets && shown.length === 0 && (
          <div className="rounded-2xl border border-dashed border-line p-10 text-center">
            <div className="font-semibold">No markets match</div>
            <p className="mt-1 text-sm text-muted">Try another category or clear the search.</p>
            <button
              className="btn-ghost mt-4"
              onClick={() => {
                setQ("");
                setCat("All");
              }}
            >
              Show all markets
            </button>
          </div>
        )}
      </section>

      <OracleBoard />
      <HowItWorks />
    </div>
  );
}

function Stat({ label, loading, children }: { label: string; loading: boolean; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-2xl font-bold tracking-tight">{loading ? <span className="skeleton inline-block h-7 w-16 align-middle" /> : children}</dd>
    </div>
  );
}
