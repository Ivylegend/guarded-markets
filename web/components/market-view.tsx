"use client";

import Link from "next/link";
import { useState } from "react";
import { CFG, invoke, Market, Status, sv, GUARD_ERRORS, spotOf } from "@/lib/soroban";
import { countdown, probYes, short, tok } from "@/lib/format";
import { useHistory, useMarket, usePosition, useQuote, refreshAfterTx } from "@/lib/hooks";
import { compactUsd, fmtUsd, meta } from "@/lib/assets";
import { useNow } from "./use-now";
import { useWallet } from "./wallet";
import { useTxLog } from "./txlog";
import { TradeForm } from "./trade-form";
import { OraclePanel } from "./oracle-panel";
import { AssetGlyph } from "./asset-glyph";
import { PriceChart } from "./price-chart";
import { LivePrice } from "./home-parts";

export function MarketView({ id }: { id: number }) {
  const { data: m, error } = useMarket(id);
  const now = useNow();

  if (error && !m)
    return (
      <div className="card mx-auto max-w-lg text-center">
        <div className="font-semibold">Market #{id} couldn&apos;t be loaded</div>
        <p className="mt-1 text-sm text-muted">It may not exist on this deployment.</p>
        <Link href="/" className="btn-primary mt-4">
          Back to all markets
        </Link>
      </div>
    );
  if (!m || now === 0) return <MarketSkeleton />;

  const asset = m.params.sources[0][2];
  const am = meta(asset);
  const p = probYes(m.pool_yes, m.pool_no);
  const expiry = Number(m.params.expiry);
  const tradable = m.status === Status.Open && (now === 0 || now < expiry);

  return (
    <div className="rise space-y-5">
      <Link href="/" className="inline-flex items-center gap-1 text-sm font-medium text-muted hover:text-ink">
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="m15 18-6-6 6-6" />
        </svg>
        All markets
      </Link>

      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-5">
          <header className="flex items-start gap-4">
            <AssetGlyph symbol={asset} size={56} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
                <span>{am.name}</span>
                <StatusPill m={m} now={now} />
              </div>
              <h1 className="mt-1 text-2xl font-bold leading-tight tracking-tight sm:text-3xl">{m.params.question}</h1>
            </div>
          </header>

          <div className="card space-y-4 p-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="num text-4xl font-bold tracking-tight" style={{ color: p >= 0.5 ? "var(--yes)" : "var(--no)" }}>
                  {(p * 100).toFixed(1)}% chance
                </div>
                <div className="mt-1 text-sm text-muted">Yes means {am.name} is at or above {fmtUsd(Number(m.params.strike) / 1e14, am.decimals)} when the market closes.</div>
              </div>
              <SpotNow asset={asset} />
            </div>
            <AssetChart asset={asset} strike={Number(m.params.strike) / 1e14} decimals={am.decimals} />
            <dl className="grid grid-cols-2 gap-4 border-t border-line pt-4 sm:grid-cols-4">
              <Stat k="Traded" v={compactUsd(Number(m.volume) / 1e7)} />
              <Stat k="Cash in play" v={compactUsd(Number(m.locked) / 1e7)} />
              <Stat
                k={now < expiry || now === 0 ? "Closes in" : "Closed"}
                v={now === 0 ? "…" : now < expiry ? countdown(expiry - now) : new Date(expiry * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
              />
              <Stat k="Trading fee" v={`${m.params.fee_bps / 100}%`} />
            </dl>
          </div>

          <OraclePanel m={m} now={now} />
        </div>

        <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          <div className="card p-5">{tradable ? <TradeForm m={m} /> : <Settlement m={m} now={now} />}</div>
          <PositionCard m={m} />
        </aside>
      </div>
    </div>
  );
}

function SpotNow({ asset }: { asset: string }) {
  const { data: q } = useQuote(asset);
  const am = meta(asset);
  return (
    <div className="text-right">
      <div className="text-sm text-muted">{am.name} now</div>
      {spotOf(q) !== null ? <LivePrice value={spotOf(q)!} decimals={am.decimals} className="text-xl font-semibold" /> : <div className="skeleton ml-auto h-7 w-24" />}
    </div>
  );
}

function AssetChart({ asset, strike, decimals }: { asset: string; strike: number; decimals: number }) {
  const { data, isLoading } = useHistory(asset);
  return (
    <div>
      <PriceChart points={data} strike={strike} decimals={decimals} height={260} loading={isLoading && !data} />
      <p className="mt-1 text-xs text-muted">Last 24 hours from Reflector. The dashed line is the strike.</p>
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{k}</dt>
      <dd className="num mt-0.5 font-semibold">{v}</dd>
    </div>
  );
}

function StatusPill({ m, now }: { m: Market; now: number }) {
  let t = "Live";
  let c = "bg-yes-soft text-yes";
  if (m.status === Status.Resolved) {
    t = `Settled ${m.outcome_yes ? "Yes" : "No"}`;
    c = m.outcome_yes ? "bg-yes-soft text-yes" : "bg-no-soft text-no";
  } else if (m.status === Status.Refunding) {
    t = "Refunding";
    c = "bg-warn-soft text-warn";
  } else if (now !== 0 && now >= Number(m.params.expiry)) {
    t = "Waiting for oracles";
    c = "bg-warn-soft text-warn";
  }
  return <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${c}`}>{t}</span>;
}

function PositionCard({ m }: { m: Market }) {
  const { address } = useWallet();
  const { data: pos, isLoading } = usePosition(m.id, address);
  if (!address) return null;
  const p = probYes(m.pool_yes, m.pool_no);
  const yes = pos?.yes ?? 0n;
  const no = pos?.no ?? 0n;
  const value = (Number(yes) * p + Number(no) * (1 - p)) / 1e7;
  const none = yes === 0n && no === 0n;
  return (
    <div className="card">
      <div className="mb-3 font-semibold">Your position</div>
      {isLoading && !pos ? (
        <div className="space-y-2">
          <div className="skeleton h-5 w-full" />
          <div className="skeleton h-5 w-2/3" />
        </div>
      ) : none ? (
        <p className="text-sm text-muted">You don&apos;t hold shares in this market yet.</p>
      ) : (
        <div className="space-y-2 text-sm">
          {yes > 0n && (
            <div className="flex justify-between">
              <span className="font-semibold text-yes">Yes</span>
              <span className="num">
                {tok(yes)} shares, pays ${tok(yes)} if Yes
              </span>
            </div>
          )}
          {no > 0n && (
            <div className="flex justify-between">
              <span className="font-semibold text-no">No</span>
              <span className="num">
                {tok(no)} shares, pays ${tok(no)} if No
              </span>
            </div>
          )}
          <div className="flex justify-between border-t border-line pt-2">
            <span className="text-muted">Worth at current odds</span>
            <span className="num font-semibold">${value.toFixed(2)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

function Settlement({ m, now }: { m: Market; now: number }) {
  const { address, sign, connect } = useWallet();
  const { push } = useTxLog();
  const { data: pos } = usePosition(m.id, address);
  const [busy, setBusy] = useState<string | null>(null);
  const expiry = Number(m.params.expiry);
  const refundAt = expiry + Number(m.params.refund_delay);

  const run = async (label: string, method: string) => {
    if (!address) return connect();
    setBusy(method);
    try {
      const args = method === "claim" ? [sv.addr(address), sv.u32(m.id)] : [sv.u32(m.id)];
      const r = await invoke(address, sign, CFG.market, method, ...args);
      let detail = label;
      if (method === "resolve" && Array.isArray(r.returnValue)) {
        const rv = r.returnValue as [string, ...unknown[]];
        detail =
          rv[0] === "Resolved"
            ? `Settled ${rv[1] ? "Yes" : "No"} at ${fmtUsd(Number(rv[2] as bigint) / 1e14, 5)}`
            : `Oracles not ready: ${GUARD_ERRORS[Number(rv[1])] ?? rv[1]}. Try again later.`;
      } else if (typeof r.returnValue === "bigint") {
        detail = `${label}: $${tok(r.returnValue)}`;
      }
      push({ label: detail, hash: r.hash });
      refreshAfterTx(address);
    } catch (e) {
      push({ label: `${label} didn't go through`, error: String((e as Error)?.message ?? e) });
    } finally {
      setBusy(null);
    }
  };

  const hasPos = !!pos && (pos.yes > 0n || pos.no > 0n);
  const am = meta(m.params.sources[0][2]);

  return (
    <div className="space-y-4">
      <div className="font-semibold">Settlement</div>
      {m.status === Status.Open && now < refundAt && (
        <>
          <p className="text-sm leading-relaxed text-muted">
            Trading has closed. Anyone can settle the market: the contract asks both oracles for a price taken after the close. If
            they&apos;re not ready or don&apos;t agree, nothing changes and you can try again. Refunds open in {countdown(Math.max(0, refundAt - now))}{" "}
            if they never agree.
          </p>
          <button className="btn-primary w-full py-3" disabled={!!busy} onClick={() => run("Settle market", "resolve")}>
            {busy === "resolve" ? "Confirm in your wallet…" : "Settle market"}
          </button>
        </>
      )}
      {m.status === Status.Open && now >= refundAt && (
        <>
          <p className="text-sm text-warn">The oracles never agreed in time. Switch the market to refunds: every Yes and No share then pays 50¢.</p>
          <button className="btn-primary w-full py-3" disabled={!!busy} onClick={() => run("Switch to refunds", "cancel")}>
            Switch to refunds
          </button>
        </>
      )}
      {m.status === Status.Resolved && (
        <div className={`rounded-xl p-4 ${m.outcome_yes ? "bg-yes-soft" : "bg-no-soft"}`}>
          <div className={`text-2xl font-bold ${m.outcome_yes ? "text-yes" : "text-no"}`}>{m.outcome_yes ? "Yes" : "No"} won</div>
          <p className="num mt-1 text-sm text-muted">
            Settled at {fmtUsd(Number(m.resolved_price) / 1e14, Math.max(am.decimals, 2))} against a {fmtUsd(Number(m.params.strike) / 1e14, am.decimals)} strike.
          </p>
        </div>
      )}
      {m.status === Status.Refunding && <p className="text-sm text-warn">Refunding: every Yes and No share pays 50¢.</p>}
      {m.status !== Status.Open && (
        <button className="btn-primary w-full py-3" disabled={!!address && (!hasPos || !!busy)} onClick={() => run("Claimed winnings", "claim")}>
          {!address ? "Connect wallet to claim" : busy === "claim" ? "Confirm in your wallet…" : hasPos ? "Claim" : "Nothing to claim"}
        </button>
      )}
      <p className="text-xs text-faint">Market created by {short(m.creator)}</p>
    </div>
  );
}

function MarketSkeleton() {
  return (
    <div className="space-y-5">
      <div className="skeleton h-4 w-24" />
      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <div className="space-y-5">
          <div className="flex gap-4">
            <div className="skeleton size-14 rounded-xl" />
            <div className="flex-1 space-y-2">
              <div className="skeleton h-4 w-24" />
              <div className="skeleton h-8 w-full" />
            </div>
          </div>
          <div className="card space-y-4 p-5">
            <div className="skeleton h-10 w-56" />
            <div className="skeleton h-[260px] w-full rounded-xl" />
          </div>
        </div>
        <div className="card space-y-3 p-5">
          <div className="skeleton h-8 w-full" />
          <div className="skeleton h-12 w-full" />
          <div className="skeleton h-14 w-full" />
          <div className="skeleton h-24 w-full" />
          <div className="skeleton h-12 w-full" />
        </div>
      </div>
    </div>
  );
}
