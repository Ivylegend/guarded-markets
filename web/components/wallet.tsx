"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { CFG } from "@/lib/soroban";

type Kit = typeof import("@creit.tech/stellar-wallets-kit/sdk").StellarWalletsKit;

interface WalletCtx {
  address: string | null;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  sign: (xdr: string) => Promise<string>;
  ready: boolean;
}

const Ctx = createContext<WalletCtx | null>(null);
const LS_KEY = "pm.address";

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const kitRef = useRef<Kit | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // The kit touches window/customElements, so load it only in the browser.
      const [{ StellarWalletsKit }, { defaultModules }, { Networks }] = await Promise.all([
        import("@creit.tech/stellar-wallets-kit/sdk"),
        import("@creit.tech/stellar-wallets-kit/modules/utils"),
        import("@creit.tech/stellar-wallets-kit/types"),
      ]);
      if (cancelled) return;
      StellarWalletsKit.init({ modules: defaultModules(), network: Networks.TESTNET });
      kitRef.current = StellarWalletsKit;
      const saved = localStorage.getItem(LS_KEY);
      if (saved) {
        try {
          const { address } = await StellarWalletsKit.getAddress();
          if (!cancelled) setAddress(address);
        } catch {
          localStorage.removeItem(LS_KEY);
        }
      }
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const connect = useCallback(async () => {
    const kit = kitRef.current;
    if (!kit) return;
    const { address } = await kit.authModal();
    localStorage.setItem(LS_KEY, address);
    setAddress(address);
  }, []);

  const disconnect = useCallback(async () => {
    await kitRef.current?.disconnect();
    localStorage.removeItem(LS_KEY);
    setAddress(null);
  }, []);

  const sign = useCallback(
    async (xdr: string) => {
      const kit = kitRef.current;
      if (!kit || !address) throw new Error("Connect a wallet first");
      const { signedTxXdr } = await kit.signTransaction(xdr, { networkPassphrase: CFG.passphrase, address });
      return signedTxXdr;
    },
    [address],
  );

  return <Ctx.Provider value={{ address, connect, disconnect, sign, ready }}>{children}</Ctx.Provider>;
}

export function useWallet() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useWallet outside WalletProvider");
  return c;
}
