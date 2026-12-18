"use client";

import useSWR, { mutate as globalMutate, type Cache, type SWRConfiguration } from "swr";
import {
  assetQuote,
  dayHistory,
  getMarket,
  getMarkets,
  getPosition,
  guardCheck,
  guardReadings,
  Market,
  Status,
  tokenBalance,
  CFG,
} from "./soroban";

// ---------- persistent cache (localStorage) so repeat visits paint instantly ----------

const LS_KEY = `pm.swr.v2.${CFG.market}`;
const PERSIST = (k: string) => k.startsWith("markets") || k.startsWith("quote:") || k.startsWith("history:");

const replacer = (_: string, v: unknown) => (typeof v === "bigint" ? { $b: v.toString() } : v);
const reviver = (_: string, v: unknown) =>
  v && typeof v === "object" && "$b" in (v as Record<string, unknown>) ? BigInt((v as { $b: string }).$b) : v;

export function localStorageProvider(): Cache {
  const map = new Map<string, unknown>();
  if (typeof window === "undefined") return map as Cache;
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) for (const [k, v] of JSON.parse(raw, reviver) as [string, unknown][]) map.set(k, v);
  } catch {
    localStorage.removeItem(LS_KEY);
  }
  const save = () => {
    try {
      const entries = [...map.entries()].filter(([k]) => PERSIST(k));
      localStorage.setItem(LS_KEY, JSON.stringify(entries, replacer));
    } catch {
      /* quota or serialisation issue: skip persisting */
    }
  };
  window.addEventListener("beforeunload", save);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && save());
  return map as Cache;
}

export const swrConfig: SWRConfiguration = {
  provider: localStorageProvider,
  revalidateOnFocus: true,
  dedupingInterval: 4000,
  keepPreviousData: true,
  errorRetryCount: 3,
};

// ---------- hooks ----------

export function useMarkets() {
  return useSWR<Market[]>("markets", getMarkets, { refreshInterval: 20_000 });
}

export function useMarket(id: number) {
  const { data: all } = useSWR<Market[]>("markets", null);
  return useSWR<Market>(`market:${id}`, () => getMarket(id), {
    refreshInterval: 15_000,
    fallbackData: all?.find((m) => m.id === id),
  });
}

export function usePosition(id: number, address: string | null) {
  return useSWR(address ? `pos:${id}:${address}` : null, () => getPosition(id, address!), { refreshInterval: 20_000 });
}

export function useBalance(address: string | null) {
  return useSWR(address ? `bal:${address}` : null, () => tokenBalance(address!), { refreshInterval: 20_000 });
}

export function useQuote(asset: string | null) {
  return useSWR(asset ? `quote:${asset}` : null, () => assetQuote(asset!), { refreshInterval: 30_000 });
}

export function useHistory(asset: string | null) {
  return useSWR(asset ? `history:${asset}` : null, () => dayHistory(asset!), {
    refreshInterval: 5 * 60_000,
    revalidateOnFocus: false,
    dedupingInterval: 60_000,
  });
}

/** What resolve() would see right now for an expired, open market. */
export function useResolveCheck(m: Market | undefined, now: number) {
  const expired = !!m && now >= Number(m.params.expiry) && m.status === Status.Open;
  const minTs = expired ? BigInt(m!.params.expiry) : 0n;
  return useSWR(m ? `guard:${m.id}:${minTs}` : null, async () => {
    const [readings, check] = await Promise.all([guardReadings(m!, minTs), guardCheck(m!, minTs)]);
    return { readings, check, minTs };
  }, { refreshInterval: 20_000 });
}

/** Revalidate everything that a transaction may have changed. */
export function refreshAfterTx(address?: string | null) {
  globalMutate((k) => typeof k === "string" && (k === "markets" || k.startsWith("market:") || k.startsWith("pos:") || k.startsWith("guard:") || (!!address && k === `bal:${address}`)));
}
