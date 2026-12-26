import { Suspense } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { LiveDashboardSection } from "@/components/LiveDashboardSection";
import { GlobalStatsBar, GlobalStatsBarSkeleton } from "@/components/cg/GlobalStatsBar";
import { MarketScreener, MarketScreenerSkeleton } from "@/components/cg/MarketScreener";
import { TrendingTile, TrendingTileSkeleton } from "@/components/cg/TrendingTile";
import { CategoriesTile, CategoriesTileSkeleton } from "@/components/cg/CategoriesTile";

/**
 * The pit (our pipeline, live, in 3D), then the terminal it turns into, then the
 * wider market from CoinGecko, labelled as such.
 */
export default function Dashboard() {
  return (
    <main className="flex flex-1 flex-col">
      <LiveDashboardSection />

      <section aria-labelledby="context-heading" className="on-ground text-on-ground">
        <div className="mx-auto max-w-[1560px] px-[var(--gutter)] pt-20 pb-6 lg:pt-28">
          <div>
            <h2 id="context-heading" className="display text-[clamp(3.25rem,9.5vw,8.5rem)]">
              Beyond the pit
            </h2>
            <p className="mt-5 max-w-[34rem] text-lg leading-normal">
              The rest of the market, from CoinGecko rather than our pipeline. Cached for 1 to 10 minutes on our server, longer when CoinGecko limits us.
            </p>
          </div>

          <div className="sheet mt-12 space-y-14 px-[var(--gutter)] py-10 lg:px-12 lg:py-14">
          <Suspense fallback={<GlobalStatsBarSkeleton />}>
            <GlobalStatsBar />
          </Suspense>

          <div className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:gap-16">
            <Suspense fallback={<TrendingTileSkeleton />}>
              <TrendingTile />
            </Suspense>
            <Suspense fallback={<CategoriesTileSkeleton />}>
              <CategoriesTile />
            </Suspense>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between gap-4">
              <h3 className="heading">Top 10 by market cap</h3>
              <Link href="/coins" className="pill pill-sm">
                All markets <ArrowRight size={14} strokeWidth={1.75} aria-hidden />
              </Link>
            </div>
            <Suspense fallback={<MarketScreenerSkeleton />}>
              <MarketScreener />
            </Suspense>
          </div>
          </div>
        </div>
      </section>
    </main>
  );
}
