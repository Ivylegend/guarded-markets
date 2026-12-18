"use client";

import { CFG, GUARD_ERRORS, Market, ReadingStatus, Status } from "@/lib/soroban";
import { ago, short } from "@/lib/format";
import { fmtUsd, meta } from "@/lib/assets";
import { useResolveCheck } from "@/lib/hooks";

const STATUS: Record<ReadingStatus, string> = {
  [ReadingStatus.Ok]: "Fresh",
  [ReadingStatus.Unavailable]: "No answer",
  [ReadingStatus.Invalid]: "Bad value",
  [ReadingStatus.Stale]: "Too old",
  [ReadingStatus.Future]: "Clock ahead",
  [ReadingStatus.TooEarly]: "From before close",
};

export function OraclePanel({ m, now }: { m: Market; now: number }) {
  const { data, isLoading, mutate, isValidating } = useResolveCheck(m, now);
  const am = meta(m.params.sources[0][2]);
  const d = Math.max(am.decimals, 2);
  const settling = data && data.minTs > 0n;
  const strike = Number(m.params.strike) / 1e14;

  return (
    <section className="card space-y-4 p-5" aria-labelledby="guard-h">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="guard-h" className="font-semibold">
            Oracle guard
          </h2>
          <p className="mt-0.5 text-sm text-muted">
            This market settles on the median of these two feeds, only if both are fresh and within{" "}
            {(m.params.max_spread_bps / 100).toFixed(1)}% of each other.
          </p>
        </div>
        <button onClick={() => mutate()} className="btn-ghost shrink-0 px-2.5 py-1.5 text-xs" aria-label="Refresh oracle readings">
          <svg viewBox="0 0 24 24" className={`size-3.5 ${isValidating ? "animate-spin" : ""}`} fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
            <path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5" />
          </svg>
          Refresh
        </button>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {m.params.sources.map((s, i) => {
          const r = data?.readings[i];
          const ok = r?.status === ReadingStatus.Ok;
          return (
            <div key={i} className="rounded-xl border border-line p-3.5">
              <div className="flex items-center justify-between">
                <a href={`${CFG.explorer}/contract/${s[1]}`} target="_blank" rel="noreferrer" className="font-semibold hover:underline" title={s[1]}>
                  {s[0]}
                </a>
                {r ? (
                  <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${ok ? "bg-yes-soft text-yes" : "bg-no-soft text-no"}`}>{STATUS[r.status]}</span>
                ) : (
                  <span className="skeleton h-5 w-14" />
                )}
              </div>
              <div className="num mt-2 text-xl font-semibold">
                {isLoading && !r ? <span className="skeleton inline-block h-6 w-24" /> : r && r.price > 0n ? fmtUsd(Number(r.price) / 1e14, d) : "No price"}
              </div>
              <div className="mt-0.5 text-xs text-muted">
                {r && r.timestamp > 0n && now > 0 ? `Updated ${ago(Number(r.timestamp), now)}` : "\u00a0"}
                <span className="ml-2 text-faint">{short(s[1])}</span>
              </div>
            </div>
          );
        })}
      </div>

      {data && (
        <div className={`rounded-xl p-3.5 text-sm ${data.check.ok ? "bg-yes-soft" : "bg-warn-soft"}`}>
          {data.check.ok ? (
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-semibold text-yes">{settling ? "Ready to settle" : "Both oracles agree"}</span>
              <span className="num">
                Median <b>{fmtUsd(Number(data.check.price.median) / 1e14, d)}</b>, {(data.check.price.spread_bps / 100).toFixed(2)}% apart.{" "}
                {settling ? (
                  <>
                    Settling now would pay <b>{Number(data.check.price.median) / 1e14 >= strike ? "Yes" : "No"}</b>.
                  </>
                ) : (
                  <>
                    Right now that&apos;s {Number(data.check.price.median) / 1e14 >= strike ? "above" : "below"} the strike.
                  </>
                )}
              </span>
            </div>
          ) : (
            <div>
              <span className="font-semibold text-warn">Guard would refuse to settle: </span>
              {GUARD_ERRORS[data.check.code] ?? `error ${data.check.code}`}.
              {data.check.code === 7 && " Waiting for both oracles to publish a price taken after the close."}
              {data.check.code === 5 && " One feed hasn't updated recently enough."}
            </div>
          )}
        </div>
      )}
      {!data && isLoading && <div className="skeleton h-12 w-full rounded-xl" />}
      {m.status === Status.Open && (
        <p className="text-xs text-faint">
          Max price age {Number(m.params.max_age_secs) / 60} minutes. If the oracles never agree within {Number(m.params.refund_delay) / 3600} hours of
          the close, the market refunds everyone.
        </p>
      )}
    </section>
  );
}
