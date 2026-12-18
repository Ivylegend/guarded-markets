import { meta } from "@/lib/assets";

export function AssetGlyph({ symbol, size = 40 }: { symbol: string; size?: number }) {
  const m = meta(symbol);
  return (
    <span
      className="grid shrink-0 place-items-center rounded-xl font-bold text-white"
      style={{ width: size, height: size, background: m.color, fontSize: size * 0.3 }}
      aria-hidden
    >
      {m.symbol === "USDC" ? "$" : m.symbol === "ETH" ? "Ξ" : m.symbol === "BTC" ? "₿" : "✦"}
    </span>
  );
}
