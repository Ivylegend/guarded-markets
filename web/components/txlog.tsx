"use client";

import { createContext, useCallback, useContext, useState } from "react";
import { CFG } from "@/lib/soroban";

export interface TxEntry {
  label: string;
  hash?: string;
  error?: string;
  at: number;
}

interface TxCtx {
  entries: TxEntry[];
  push: (e: Omit<TxEntry, "at">) => void;
}

const Ctx = createContext<TxCtx | null>(null);

export function TxLogProvider({ children }: { children: React.ReactNode }) {
  const [entries, setEntries] = useState<TxEntry[]>([]);
  const push = useCallback((e: Omit<TxEntry, "at">) => {
    const entry = { ...e, at: Date.now() };
    setEntries((xs) => [entry, ...xs].slice(0, 4));
    setTimeout(() => setEntries((xs) => xs.filter((x) => x !== entry)), e.error ? 12_000 : 9_000);
  }, []);
  const dismiss = (at: number) => setEntries((xs) => xs.filter((x) => x.at !== at));
  return (
    <Ctx.Provider value={{ entries, push }}>
      {children}
      <div className="fixed bottom-4 right-4 z-[60] w-96 max-w-[calc(100vw-2rem)] space-y-2" aria-live="polite">
        {entries.map((e) => (
          <div
            key={e.at}
            className="sheet-in flex gap-3 rounded-2xl border border-line bg-surface p-3 text-sm"
            style={{ boxShadow: "var(--shadow)" }}
          >
            <span className={`mt-1.5 size-2 shrink-0 rounded-full ${e.error ? "bg-no" : "bg-yes"}`} />
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{e.label}</div>
              {e.hash && (
                <a
                  className="num block truncate text-xs text-accent hover:underline"
                  href={`${CFG.explorer}/tx/${e.hash}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  View transaction {e.hash.slice(0, 10)}…
                </a>
              )}
              {e.error && <div className="mt-0.5 break-words text-xs text-muted">{e.error}</div>}
            </div>
            <button onClick={() => dismiss(e.at)} className="self-start text-faint hover:text-ink" aria-label="Dismiss">
              ✕
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export function useTxLog() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useTxLog outside provider");
  return c;
}
