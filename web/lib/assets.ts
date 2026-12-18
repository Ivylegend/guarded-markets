export interface AssetMeta {
  symbol: string;
  name: string;
  category: "Bitcoin" | "Ethereum" | "Stellar" | "Stablecoins";
  color: string; // the asset's own brand colour, used only for its glyph
  decimals: number; // display decimals for USD prices
}

export const ASSETS: Record<string, AssetMeta> = {
  BTC: { symbol: "BTC", name: "Bitcoin", category: "Bitcoin", color: "#F7931A", decimals: 0 },
  ETH: { symbol: "ETH", name: "Ethereum", category: "Ethereum", color: "#627EEA", decimals: 2 },
  XLM: { symbol: "XLM", name: "Stellar", category: "Stellar", color: "#7D8AA8", decimals: 4 },
  USDC: { symbol: "USDC", name: "USD Coin", category: "Stablecoins", color: "#2775CA", decimals: 4 },
};

export const meta = (s: string): AssetMeta =>
  ASSETS[s] ?? { symbol: s, name: s, category: "Stellar", color: "#888", decimals: 4 };

export function fmtUsd(v: number, decimals?: number): string {
  const d = decimals ?? (v >= 1000 ? 0 : v >= 1 ? 2 : 4);
  return "$" + v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function compactUsd(v: number): string {
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}m`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}k`;
  return `$${v.toFixed(0)}`;
}
