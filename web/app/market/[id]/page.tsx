import { Suspense } from "react";
import { MarketView } from "@/components/market-view";

export default function MarketPage({ params }: PageProps<"/market/[id]">) {
  return (
    <Suspense fallback={<div className="skeleton h-96 w-full rounded-2xl" />}>
      {params.then(({ id }) => (
        <MarketView id={Number(id)} />
      ))}
    </Suspense>
  );
}
