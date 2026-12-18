import { CFG } from "@/lib/soroban";

export function Footer() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-sm text-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p>Stellar testnet only. Contracts are unaudited, and tUSD has no value.</p>
        <p className="flex gap-4">
          <a className="hover:text-ink" href={`${CFG.explorer}/contract/${CFG.market}`} target="_blank" rel="noreferrer">
            Market contract
          </a>
          <a className="hover:text-ink" href={`${CFG.explorer}/contract/${CFG.guard}`} target="_blank" rel="noreferrer">
            Oracle guard
          </a>
        </p>
      </div>
    </footer>
  );
}
