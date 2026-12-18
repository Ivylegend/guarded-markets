"use client";

import { ThemeProvider } from "next-themes";
import { SWRConfig } from "swr";
import { swrConfig } from "@/lib/hooks";
import { WalletProvider } from "./wallet";
import { TxLogProvider } from "./txlog";
import { QuickTradeProvider } from "./quick-trade";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <SWRConfig value={swrConfig}>
        <WalletProvider>
          <TxLogProvider>
            <QuickTradeProvider>{children}</QuickTradeProvider>
          </TxLogProvider>
        </WalletProvider>
      </SWRConfig>
    </ThemeProvider>
  );
}
