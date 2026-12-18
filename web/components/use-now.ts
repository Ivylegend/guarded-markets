"use client";

import { useEffect, useState } from "react";

/** Unix seconds, ticking every second. Starts at 0 on the server render to avoid hydration drift. */
export function useNow(): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Math.floor(Date.now() / 1000));
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}
