"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  adminInfo,
  AdminInfo,
  CFG,
  currentMedian,
  getMarkets,
  GUARD_ERRORS,
  GUARDED_ASSETS,
  invoke,
  Market,
  marketParamsScVal,
  sourcesFor,
  Status,
  sv,
  tokenBalance,
} from "@/lib/soroban";
import { short, tok, toUnits, TOKEN_DECIMALS, PRICE_DECIMALS, usd } from "@/lib/format";
import { useWallet } from "@/components/wallet";
import { useTxLog } from "@/components/txlog";
import { refreshAfterTx } from "@/lib/hooks";

// Midnight New Year's Eve, UTC+1
const NYE = Date.UTC(2026, 11, 31, 23, 0, 0);

function toLocalInput(ms: number) {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function AdminPage() {
  const { address, connect, sign } = useWallet();
  const { push } = useTxLog();
  const [info, setInfo] = useState<AdminInfo | null>(null);
  const [markets, setMarkets] = useState<Market[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [i, ms] = await Promise.all([adminInfo(), getMarkets()]);
      setInfo(i);
      setMarkets(ms);
      setErr(null);
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, [load]);

  const tx = async (key: string, label: string, method: string, ...args: Parameters<typeof invoke>[4][]) => {
    if (!address) return;
    setBusy(key);
    try {
      const r = await invoke(address, sign, CFG.market, method, ...args);
      push({ label, hash: r.hash });
      refreshAfterTx(address);
      load();
    } catch (e) {
      push({ label: `${label} failed`, error: String((e as Error)?.message ?? e) });
    } finally {
      setBusy(null);
    }
  };

  const isAdmin = !!address && info?.admin === address;
  const isPending = !!address && info?.pending === address;

  return (
    <div className="space-y-4">
      <Link href="/" className="text-sm text-muted hover:text-ink">
        ← All markets
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">Admin</h1>
      {err && <div className="card text-sm text-no">{err}</div>}

      <div className="card grid gap-3 text-sm sm:grid-cols-2">
        <Field k="Admin" v={info ? info.admin : "…"} mono />
        <Field k="Pending admin" v={info ? info.pending ?? "none" : "…"} mono />
        <Field k="Guard for new markets" v={info ? info.guard : "…"} mono />
        <Field k="Trading" v={info ? (info.paused ? "PAUSED" : "live") : "…"} />
        <Field k="Market contract" v={CFG.market} mono />
        <Field
          k="You"
          v={!address ? "not connected" : isAdmin ? `${short(address)}: admin` : isPending ? `${short(address)}: pending admin` : `${short(address)}: not admin`}
        />
      </div>

      {!address && (
        <div className="card flex items-center justify-between">
          <span className="text-sm text-muted">Connect the admin wallet to manage markets.</span>
          <button className="btn-primary" onClick={connect}>
            Connect
          </button>
        </div>
      )}

      {isPending && (
        <div className="card space-y-2 border-accent">
          <div className="font-medium">You have been nominated as admin</div>
          <p className="text-sm text-muted">Accepting makes this wallet the market admin. The current admin loses access.</p>
          <button className="btn-primary" disabled={!!busy} onClick={() => tx("accept", "Accepted admin role", "accept_admin")}>
            {busy === "accept" ? "Confirm in wallet…" : "Accept admin role"}
          </button>
        </div>
      )}

      {address && info && !isAdmin && !isPending && (
        <div className="card space-y-2 text-sm text-muted">
          <div className="font-medium text-ink">This wallet is not the admin</div>
          <p>The admin is the deploy key. To move admin rights to this wallet, run from the repo root:</p>
          <pre className="overflow-x-auto rounded bg-bg p-2 font-mono text-xs text-ink">
            ./scripts/transfer-admin.sh {address}
          </pre>
          <p>then reload this page and click <b>Accept admin role</b>.</p>
        </div>
      )}

      {isAdmin && info && (
        <>
          <div className="card flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-medium">Pause switch</div>
              <div className="text-sm text-muted">
                Pausing blocks new markets, buys and sells. Resolve, claims, refunds and LP withdrawals keep working.
              </div>
            </div>
            <button
              className={info.paused ? "btn-primary" : "btn-ghost border-no text-no"}
              disabled={!!busy}
              onClick={() => tx("pause", info.paused ? "Trading resumed" : "Trading paused", "set_paused", sv.bool(!info.paused))}
            >
              {busy === "pause" ? "…" : info.paused ? "Resume trading" : "Pause trading"}
            </button>
          </div>

          <CreateMarket address={address!} busy={busy} setBusy={setBusy} />

          <LpWithdrawals markets={markets} address={address!} busy={busy} tx={tx} />

          <ProposeAdmin busy={busy} tx={tx} />
        </>
      )}
    </div>
  );
}

function Field({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="label">{k}</div>
      <div className={`truncate ${mono ? "font-mono text-xs" : ""}`} title={v}>
        {v}
      </div>
    </div>
  );
}

function CreateMarket({ address, busy, setBusy }: { address: string; busy: string | null; setBusy: (s: string | null) => void }) {
  const { sign } = useWallet();
  const { push } = useTxLog();
  const [asset, setAsset] = useState<string>("XLM");
  const [strike, setStrike] = useState("0.12");
  const [expiry, setExpiry] = useState(() => toLocalInput(NYE));
  const [liquidity, setLiquidity] = useState("1000");
  const [feeBps, setFeeBps] = useState("100");
  const [maxAgeMin, setMaxAgeMin] = useState("60");
  const [spreadBps, setSpreadBps] = useState("150");
  const [refundH, setRefundH] = useState("24");
  const [question, setQuestion] = useState("");
  const [median, setMedian] = useState<string>("…");
  const [bal, setBal] = useState<bigint | null>(null);

  const autoQ = useMemo(() => {
    const d = new Date(expiry);
    return `Will ${asset} be at or above $${strike} on ${isNaN(d.getTime()) ? "…" : d.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}?`;
  }, [asset, strike, expiry]);

  useEffect(() => {
    setMedian("…");
    currentMedian(sourcesFor(asset), BigInt(Number(maxAgeMin || "0") * 60), Number(spreadBps || "0"))
      .then((r) => setMedian(r.ok ? usd(r.price.median, 5) : `guard rejects: ${GUARD_ERRORS[r.code] ?? r.code}`))
      .catch(() => setMedian("unavailable"));
  }, [asset, maxAgeMin, spreadBps]);

  useEffect(() => {
    tokenBalance(address).then(setBal).catch(() => setBal(null));
  }, [address, busy]);

  const strikeUnits = toUnits(strike, PRICE_DECIMALS);
  const liqUnits = toUnits(liquidity, TOKEN_DECIMALS);
  const expirySecs = Math.floor(new Date(expiry).getTime() / 1000);
  const valid =
    !!strikeUnits && strikeUnits > 0n && !!liqUnits && liqUnits > 0n && expirySecs > Date.now() / 1000 && Number(feeBps) <= 500;

  const submit = async () => {
    if (!valid) return;
    setBusy("create");
    try {
      const params = marketParamsScVal({
        question: question.trim() || autoQ,
        sources: sourcesFor(asset),
        strike: strikeUnits!,
        expiry: BigInt(expirySecs),
        collateral: CFG.token,
        fee_bps: Number(feeBps),
        max_age_secs: BigInt(Number(maxAgeMin) * 60),
        max_spread_bps: Number(spreadBps),
        refund_delay: BigInt(Number(refundH) * 3600),
        liquidity: liqUnits!,
      });
      const r = await invoke(address, sign, CFG.market, "create_market", params);
      push({ label: `Created market #${r.returnValue}`, hash: r.hash });
      setQuestion("");
      refreshAfterTx(address);
    } catch (e) {
      push({ label: "Create market failed", error: String((e as Error)?.message ?? e) });
    } finally {
      setBusy(null);
    }
  };

  const input = "field";
  return (
    <div className="card space-y-3">
      <div className="font-medium">Create market</div>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-sm">
          <div className="label mb-1">Asset (Reflector + RedStone)</div>
          <select className={input} value={asset} onChange={(e) => setAsset(e.target.value)}>
            {GUARDED_ASSETS.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
          <div className="mt-1 text-xs text-muted">now: {median}</div>
        </label>
        <label className="block text-sm">
          <div className="label mb-1">Strike (USD, YES if ≥)</div>
          <input className={input} value={strike} onChange={(e) => setStrike(e.target.value)} />
        </label>
        <label className="block text-sm">
          <div className="label mb-1">Expiry (your local time)</div>
          <input type="datetime-local" className={input} value={expiry} onChange={(e) => setExpiry(e.target.value)} />
        </label>
        <label className="block text-sm">
          <div className="label mb-1">Liquidity (tUSD)</div>
          <input className={input} value={liquidity} onChange={(e) => setLiquidity(e.target.value)} />
          <div className="mt-1 text-xs text-muted">your balance: {bal === null ? "…" : tok(bal)} tUSD</div>
        </label>
        <label className="block text-sm">
          <div className="label mb-1">Fee (bps, ≤ 500)</div>
          <input className={input} value={feeBps} onChange={(e) => setFeeBps(e.target.value)} />
        </label>
        <label className="block text-sm">
          <div className="label mb-1">Max oracle age (min)</div>
          <input className={input} value={maxAgeMin} onChange={(e) => setMaxAgeMin(e.target.value)} />
        </label>
        <label className="block text-sm">
          <div className="label mb-1">Max spread (bps)</div>
          <input className={input} value={spreadBps} onChange={(e) => setSpreadBps(e.target.value)} />
        </label>
        <label className="block text-sm">
          <div className="label mb-1">Refund after (hours past expiry)</div>
          <input className={input} value={refundH} onChange={(e) => setRefundH(e.target.value)} />
        </label>
      </div>
      <label className="block text-sm">
        <div className="label mb-1">Question</div>
        <input className={`${input} font-sans`} placeholder={autoQ} value={question} onChange={(e) => setQuestion(e.target.value)} />
      </label>
      <button className="btn-primary w-full py-2" disabled={!valid || !!busy} onClick={submit}>
        {busy === "create" ? "Confirm in wallet…" : "Create market"}
      </button>
      <p className="text-xs text-muted">
        The liquidity comes from this wallet and seeds the pool at 50/50. You get it back, plus fees, via LP withdraw after settlement.
        The market keeps the guard address it was created with.
      </p>
    </div>
  );
}

function LpWithdrawals({
  markets,
  address,
  busy,
  tx,
}: {
  markets: Market[];
  address: string;
  busy: string | null;
  tx: (key: string, label: string, method: string, ...args: Parameters<typeof invoke>[4][]) => Promise<void>;
}) {
  const mine = markets.filter((m) => m.creator === address);
  if (mine.length === 0) return null;
  return (
    <div className="card space-y-2">
      <div className="font-medium">Your markets (as liquidity provider)</div>
      <table className="w-full text-sm">
        <tbody>
          {mine.map((m) => {
            const settled = m.status !== Status.Open;
            return (
              <tr key={m.id} className="border-t border-line">
                <td className="py-1.5 pr-2">
                  <Link href={`/market/${m.id}`} className="hover:underline">
                    #{m.id} {m.params.question}
                  </Link>
                </td>
                <td className="num whitespace-nowrap text-right text-muted">fees {tok(m.fees)}</td>
                <td className="pl-2 text-right">
                  {m.lp_withdrawn ? (
                    <span className="text-xs text-muted">withdrawn</span>
                  ) : settled ? (
                    <button
                      className="btn-ghost text-xs"
                      disabled={!!busy}
                      onClick={() => tx(`lp${m.id}`, `LP withdrawn from #${m.id}`, "withdraw_lp", sv.u32(m.id))}
                    >
                      Withdraw
                    </button>
                  ) : (
                    <span className="text-xs text-muted">open</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ProposeAdmin({
  busy,
  tx,
}: {
  busy: string | null;
  tx: (key: string, label: string, method: string, ...args: Parameters<typeof invoke>[4][]) => Promise<void>;
}) {
  const [to, setTo] = useState("");
  const ok = /^G[A-Z2-7]{55}$/.test(to.trim());
  return (
    <div className="card space-y-2">
      <div className="font-medium">Transfer admin (two-step)</div>
      <p className="text-sm text-muted">The new address must open this page with its own wallet and accept.</p>
      <div className="flex gap-2">
        <input
          className="num w-full rounded-lg border border-line bg-bg px-3 py-2 text-xs outline-none focus:border-accent"
          placeholder="G…"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        <button className="btn-ghost whitespace-nowrap" disabled={!ok || !!busy} onClick={() => tx("propose", "Admin proposed", "propose_admin", sv.addr(to.trim()))}>
          Propose
        </button>
      </div>
    </div>
  );
}
