"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { PricePoint } from "@/lib/soroban";
import { fmtUsd } from "@/lib/assets";

/**
 * Single-series price line (Reflector history) with the market's strike as a labelled reference
 * line. One series → no legend; hover gives a crosshair + tooltip.
 */
export function PriceChart({
  points,
  strike,
  decimals,
  height = 220,
  loading,
}: {
  points: PricePoint[] | undefined;
  strike?: number;
  decimals?: number;
  height?: number;
  loading?: boolean;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  const gid = useId().replace(/:/g, "");

  useEffect(() => {
    if (!wrap.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, e.contentRect.width)));
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);

  const pad = { t: 12, r: 64, b: 22, l: 4 };
  const geo = useMemo(() => {
    if (!points || points.length < 2) return null;
    const t0 = points[0].t;
    const t1 = points[points.length - 1].t;
    const vals = points.map((p) => p.p);
    if (strike !== undefined) vals.push(strike);
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    const span = hi - lo || hi * 0.01;
    lo -= span * 0.12;
    hi += span * 0.12;
    const x = (t: number) => pad.l + ((t - t0) / (t1 - t0 || 1)) * (w - pad.l - pad.r);
    const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (height - pad.t - pad.b);
    const line = points.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.p).toFixed(1)}`).join("");
    const area = `${line}L${x(t1)},${height - pad.b}L${x(t0)},${height - pad.b}Z`;
    const ticks = [0, 0.5, 1].map((f) => lo + (hi - lo) * (0.15 + f * 0.7));
    return { x, y, line, area, ticks, t0, t1 };
  }, [points, strike, w, height, pad.l, pad.r, pad.t, pad.b]);

  if (loading || !geo || !points) {
    return (
      <div ref={wrap} style={{ height }} className="skeleton w-full rounded-xl">
        {!loading && points && points.length < 2 && (
          <div className="grid h-full place-items-center text-sm text-muted">Not enough price history yet</div>
        )}
      </div>
    );
  }

  const last = points[points.length - 1];
  const hp = hover !== null ? points[hover] : null;

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * w;
    let best = 0;
    let bd = Infinity;
    points.forEach((p, i) => {
      const d = Math.abs(geo.x(p.t) - px);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    setHover(best);
  };

  const fmtTime = (t: number) => new Date(t * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

  return (
    <div ref={wrap} className="relative w-full" style={{ height }}>
      <svg
        viewBox={`0 0 ${w} ${height}`}
        width="100%"
        height={height}
        className="touch-none select-none"
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
        role="img"
        aria-label={`Price over the last ${Math.round((geo.t1 - geo.t0) / 3600)} hours, last ${fmtUsd(last.p, decimals)}`}
      >
        <defs>
          <linearGradient id={`g${gid}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {geo.ticks.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={w - pad.r} y1={geo.y(v)} y2={geo.y(v)} stroke="var(--line)" strokeWidth="1" />
            {(strike === undefined || Math.abs(geo.y(v) - geo.y(strike)) > 18) && (
              <text x={w - pad.r + 8} y={geo.y(v) + 4} fontSize="11" fill="var(--faint)" className="num">
                {fmtUsd(v, decimals)}
              </text>
            )}
          </g>
        ))}
        <path d={geo.area} fill={`url(#g${gid})`} />
        <path d={geo.line} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {strike !== undefined && (
          <g>
            <line
              x1={pad.l}
              x2={w - pad.r}
              y1={geo.y(strike)}
              y2={geo.y(strike)}
              stroke="var(--ink)"
              strokeOpacity="0.55"
              strokeWidth="1.5"
              strokeDasharray="5 5"
            />
            <rect x={w - pad.r + 4} y={geo.y(strike) - 10} width={pad.r - 6} height={20} rx="6" fill="var(--ink)" />
            <text x={w - pad.r + 8} y={geo.y(strike) + 4} fontSize="11" fontWeight="600" fill="var(--bg)" className="num">
              {fmtUsd(strike, decimals)}
            </text>
          </g>
        )}
        <circle cx={geo.x(last.t)} cy={geo.y(last.p)} r="4" fill="var(--accent)" stroke="var(--surface)" strokeWidth="2" />
        <text x={pad.l} y={height - 6} fontSize="11" fill="var(--faint)">
          {fmtTime(geo.t0)}
        </text>
        <text x={w - pad.r} y={height - 6} fontSize="11" fill="var(--faint)" textAnchor="end">
          now
        </text>
        {hp && (
          <g>
            <line x1={geo.x(hp.t)} x2={geo.x(hp.t)} y1={pad.t} y2={height - pad.b} stroke="var(--faint)" strokeWidth="1" />
            <circle cx={geo.x(hp.t)} cy={geo.y(hp.p)} r="5" fill="var(--accent)" stroke="var(--surface)" strokeWidth="2" />
          </g>
        )}
      </svg>
      {hp && (
        <div
          className="pointer-events-none absolute top-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs"
          style={{
            left: Math.min(Math.max(geo.x(hp.t) / w, 0.12), 0.78) * 100 + "%",
            transform: "translateX(-50%)",
            boxShadow: "var(--shadow)",
          }}
        >
          <div className="num font-semibold">{fmtUsd(hp.p, decimals)}</div>
          <div className="text-muted">{fmtTime(hp.t)}</div>
        </div>
      )}
    </div>
  );
}
