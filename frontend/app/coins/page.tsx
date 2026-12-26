import { Suspense } from "react";
import { MarketScreener, MarketScreenerSkeleton } from "@/components/cg/MarketScreener";

const PER_PAGE = 25;

/**
 * /coins: the CoinGecko market screener, paginated by `?page=N`.
 * Next.js 16: `searchParams` is a Promise and must be awaited.
 */
export default async function CoinsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const { page } = await searchParams;
  const currentPage = Math.max(1, Number(page) || 1);

  return (
    <main className="mx-auto w-full max-w-[1560px] flex-1 px-[var(--gutter)] pt-10 pb-6 text-on-ground">
      <h1 className="display text-[clamp(4rem,13vw,12rem)]">Markets</h1>
      <p className="mt-4 max-w-[40rem] text-base leading-normal">
        All coins by market cap from CoinGecko, cached for 60 s on our server, longer when
        CoinGecko limits us. The 8 assets our pipeline
        tracks (BTC, ETH, SOL, XRP, ADA, DOGE, AVAX, POL) open with live trades; every other coin charts from
        CoinGecko.
      </p>

      <div className="sheet mt-10 px-[var(--gutter)] py-8 lg:px-12 lg:py-12">
        <Suspense key={currentPage} fallback={<MarketScreenerSkeleton perPage={PER_PAGE} />}>
          <MarketScreener page={currentPage} perPage={PER_PAGE} paginate />
        </Suspense>
      </div>
    </main>
  );
}
