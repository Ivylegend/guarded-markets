"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Market } from "@/lib/soroban";
import { useMarkets } from "@/lib/hooks";
import { TradeForm } from "./trade-form";
import { AssetGlyph } from "./asset-glyph";

interface QuickTradeCtx {
  open: (marketId: number, yes: boolean) => void;
}
const Ctx = createContext<QuickTradeCtx | null>(null);

export function useQuickTrade() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useQuickTrade outside provider");
  return c;
}

export function QuickTradeProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<{ id: number; yes: boolean } | null>(null);
  const { data: markets } = useMarkets();
  const m: Market | undefined = state ? markets?.find((x) => x.id === state.id) : undefined;
  const close = useCallback(() => setState(null), []);

  useEffect(() => {
    if (!state) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [state, close]);

  return (
    <Ctx.Provider value={{ open: (id, yes) => setState({ id, yes }) }}>
      {children}
      {state && m && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal aria-label={m.params.question}>
          <button className="fade-in absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={close} aria-label="Close" />
          <div className="sheet-in relative w-full max-w-md rounded-t-3xl border border-line bg-surface p-5 sm:rounded-3xl" style={{ boxShadow: "var(--shadow)" }}>
            <div className="mb-4 flex items-start gap-3">
              <AssetGlyph symbol={m.params.sources[0][2]} size={40} />
              <div className="min-w-0 flex-1">
                <div className="font-semibold leading-snug">{m.params.question}</div>
                <Link href={`/market/${m.id}`} onClick={close} className="text-xs font-medium text-accent hover:underline">
                  See chart and oracle details
                </Link>
              </div>
              <button onClick={close} className="grid size-8 place-items-center rounded-lg text-faint hover:bg-raised hover:text-ink" aria-label="Close">
                ✕
              </button>
            </div>
            <TradeForm m={m} initialYes={state.yes} onDone={close} />
          </div>
        </div>
      )}
    </Ctx.Provider>
  );
}
