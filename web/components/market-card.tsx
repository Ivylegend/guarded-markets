"use client";

import Link from "next/link";
import { Market, Status } from "@/lib/soroban";
import { probYes } from "@/lib/format";
import { compactUsd, fmtUsd, meta } from "@/lib/assets";
import { AssetGlyph } from "./asset-glyph";
import { useQuickTrade } from "./quick-trade";

/** Semicircle "chance" gauge. */
export function Gauge({ p, size = 64 }: { p: number; size?: number }) {
  const r = size / 2 - 5;
  const c = Math.PI * r;
  const color = p >= 0.5 ? "var(--yes)" : "var(--no)";
  return (
    <div className="relative shrink-0" style={{ width: size, height: size / 2 + 12 }}>
      <svg width={size} height={size / 2 + 4} viewBox={`0 0 ${size} ${size / 2 + 4}`} aria-hidden>
        <path d={`M5,${size / 2} A${r},${r} 0 0 1 ${size - 5},${size / 2}`} fill="none" stroke="var(--raised)" strokeWidth="6" strokeLinecap="round" />
        <path
          d={`M5,${size / 2} A${r},${r} 0 0 1 ${size - 5},${size / 2}`}
          fill="none"
          stroke={color}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={`${c * p} ${c}`}
          style={{ transition: "stroke-dasharray 0.8s cubic-bezier(0.2,0.7,0.2,1)" }}
        />
      </svg>
      <div className="absolute inset-x-0 bottom-0 text-center leading-none">
        <div className="num text-[15px] font-bold">{Math.round(p * 100)}%</div>
        <div className="text-[10px] text-muted">chance</div>
      </div>
    </div>
  );
}

export function MarketCard({ m, now }: { m: Market; now: number }) {
  const { open } = useQuickTrade();
  const p = probYes(m.pool_yes, m.pool_no);
  const asset = m.params.sources[0][2];
  const am = meta(asset);
  const expiry = Number(m.params.expiry);
  const live = m.status === Status.Open && (now === 0 || now < expiry);
  const settled = m.status !== Status.Open;

  return (
    <article className="group relative flex flex-col rounded-2xl border border-line bg-surface p-4 transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-faint/50" style={{ boxShadow: "var(--shadow)" }}>
      <Link href={`/market/${m.id}`} className="absolute inset-0 z-0 rounded-2xl" aria-label={m.params.question} />
      <div className="flex items-start gap-3">
        <AssetGlyph symbol={asset} size={40} />
        <h3 className="line-clamp-2 flex-1 text-[15px] font-semibold leading-snug">{m.params.question}</h3>
        <Gauge p={p} />
      </div>
      <div className="mt-auto pt-4">
        {live ? (
          <div className="relative z-10 grid grid-cols-2 gap-2">
            <button className="btn-yes num" onClick={() => open(m.id, true)}>
              Yes <span className="opacity-80">{(p * 100).toFixed(0)}¢</span>
            </button>
            <button className="btn-no num" onClick={() => open(m.id, false)}>
              No <span className="opacity-80">{((1 - p) * 100).toFixed(0)}¢</span>
            </button>
          </div>
        ) : settled ? (
          <div className={`rounded-xl py-2 text-center text-sm font-semibold ${m.status === Status.Refunding ? "bg-warn-soft text-warn" : m.outcome_yes ? "bg-yes-soft text-yes" : "bg-no-soft text-no"}`}>
            {m.status === Status.Refunding ? "Refunding" : `Settled ${m.outcome_yes ? "Yes" : "No"}`}
          </div>
        ) : (
          <div className="rounded-xl bg-warn-soft py-2 text-center text-sm font-semibold text-warn">Waiting for oracles to settle</div>
        )}
        <div className="num mt-3 flex items-center justify-between text-xs text-muted">
          <span>{compactUsd(Number(m.volume) / 1e7)} traded</span>
          <span>
            {am.name} {fmtUsd(Number(m.params.strike) / 1e14, am.decimals)} strike
          </span>
        </div>
      </div>
    </article>
  );
}

export function MarketCardSkeleton() {
  return (
    <div className="flex flex-col rounded-2xl border border-line bg-surface p-4" style={{ boxShadow: "var(--shadow)" }}>
      <div className="flex items-start gap-3">
        <div className="skeleton size-10 rounded-xl" />
        <div className="flex-1 space-y-2">
          <div className="skeleton h-4 w-full" />
          <div className="skeleton h-4 w-2/3" />
        </div>
        <div className="skeleton h-11 w-16 rounded-full" />
      </div>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <div className="skeleton h-9 rounded-xl" />
        <div className="skeleton h-9 rounded-xl" />
      </div>
      <div className="mt-3 flex justify-between">
        <div className="skeleton h-3 w-20" />
        <div className="skeleton h-3 w-28" />
      </div>
    </div>
  );
}
