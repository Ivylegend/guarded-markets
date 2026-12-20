"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useTheme } from "next-themes";
import { useWallet } from "./wallet";
import { useTxLog } from "./txlog";
import { CFG, ContractError, invoke, sv } from "@/lib/soroban";
import { useBalance, refreshAfterTx } from "@/lib/hooks";
import { short, tok } from "@/lib/format";

export function Logo() {
  // Two feeds converging on one settled point: the guard's median.
  return (
    <svg viewBox="0 0 28 28" className="size-7" aria-hidden>
      <rect width="28" height="28" rx="8" className="fill-accent" />
      <path d="M6 9c5 0 6 5 8 5M6 19c5 0 6-5 8-5" className="stroke-on-accent" strokeWidth="2" fill="none" strokeLinecap="round" />
      <circle cx="19" cy="14" r="3.2" className="fill-on-accent" />
    </svg>
  );
}

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const dark = mounted && resolvedTheme === "dark";
  return (
    <button
      onClick={() => setTheme(dark ? "light" : "dark")}
      className="grid size-9 place-items-center rounded-xl border border-line bg-surface text-muted transition-colors hover:text-ink"
      aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
      title={dark ? "Light mode" : "Dark mode"}
    >
      {!mounted ? (
        <span className="size-4" />
      ) : dark ? (
        <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
        </svg>
      )}
    </button>
  );
}

export function Header() {
  const { address, connect, disconnect, sign, ready } = useWallet();
  const { push } = useTxLog();
  const { data: bal } = useBalance(address);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => menuRef.current && !menuRef.current.contains(e.target as Node) && setMenu(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const faucet = async () => {
    if (!address) return;
    setBusy(true);
    try {
      const r = await invoke(address, sign, CFG.token, "faucet", sv.addr(address));
      push({ label: "Added 1,000 tUSD to your wallet", hash: r.hash });
      refreshAfterTx(address);
    } catch (e) {
      const msg =
        e instanceof ContractError && e.code === 5
          ? "You can claim test dollars once an hour. Try again later."
          : String((e as Error).message ?? e);
      push({ label: "Couldn't add test dollars", error: msg });
    } finally {
      setBusy(false);
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-bg/80 backdrop-blur-xl">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5">
          <Logo />
          <span className="whitespace-nowrap text-[17px] font-semibold tracking-tight">Guarded Markets</span>
          <span className="hidden rounded-md bg-warn-soft px-1.5 py-0.5 text-[11px] font-semibold text-warn sm:inline">Testnet</span>
        </Link>
        <div className="flex items-center gap-2">
          {address && (
            <>
              <div className="hidden items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-sm sm:flex">
                <span className="text-muted">Cash</span>
                <span className="num font-semibold">{bal === undefined ? "…" : `$${tok(bal)}`}</span>
              </div>
              <button onClick={faucet} disabled={busy} className="btn-ghost whitespace-nowrap" title="Get 1,000 test dollars">
                {busy ? "Adding…" : (
                  <>
                    <span className="sm:hidden">+$1k</span>
                    <span className="hidden sm:inline">Get test dollars</span>
                  </>
                )}
              </button>
            </>
          )}
          <ThemeToggle />
          {address ? (
            <div className="relative" ref={menuRef}>
              <button onClick={() => setMenu((v) => !v)} className="btn-ghost num" aria-expanded={menu}>
                <span className="size-2 rounded-full bg-yes" />
                {short(address)}
              </button>
              {menu && (
                <div className="sheet-in absolute right-0 top-12 w-56 rounded-2xl border border-line bg-surface p-1.5 text-sm" style={{ boxShadow: "var(--shadow)" }}>
                  <a
                    className="block rounded-xl px-3 py-2 hover:bg-raised"
                    href={`${CFG.explorer}/account/${address}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    View account on explorer
                  </a>
                  <button
                    className="block w-full rounded-xl px-3 py-2 text-left hover:bg-raised"
                    onClick={() => navigator.clipboard.writeText(address).then(() => setMenu(false))}
                  >
                    Copy address
                  </button>
                  <button
                    className="block w-full rounded-xl px-3 py-2 text-left text-no hover:bg-no-soft"
                    onClick={() => {
                      setMenu(false);
                      disconnect();
                    }}
                  >
                    Disconnect
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button onClick={connect} disabled={!ready} className="btn-primary whitespace-nowrap">
              {ready ? (
                <>
                  <span className="sm:hidden">Connect</span>
                  <span className="hidden sm:inline">Connect wallet</span>
                </>
              ) : (
                "Loading…"
              )}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
