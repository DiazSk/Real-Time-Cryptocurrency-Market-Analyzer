"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { ArrowRight } from "lucide-react";
import { AlertsFeed } from "@/components/alerts/AlertsFeed";
import { LivePriceChart, useLiveWindow } from "@/components/coin/LivePriceChart";
import { LiveProvenance, PriceHero } from "@/components/coin/PriceHero";
import { PriceChart } from "@/components/coin/PriceChart";
import { CandleTable } from "@/components/ohlc/CandleTable";
import type { PitHandle } from "@/components/pit/PitStage";
import { PitStory } from "@/components/pit/PitStory";
import { StatsPanel } from "@/components/stats/StatsPanel";
import { useChange, Watchlist } from "@/components/ticker/Watchlist";
import { api } from "@/lib/api";
import type { SymbolMeta, TradeFrame } from "@/lib/types";
import { useJacket } from "@/lib/use-jacket";
import { useLiveTrades, useNowSeconds, useSettled } from "@/lib/ws";

gsap.registerPlugin(ScrollTrigger);

const NONE: SymbolMeta[] = [];

/**
 * The live half of `/`. One ALL-symbols WebSocket feeds the pit, the giant price
 * and the terminal, so every surface shows the same trade at the same moment.
 */
export function LiveDashboardSection() {
  const [symbol, setSymbol] = useState("BTC");
  const pit = useRef<PitHandle>(null);
  const previous = useRef<Record<string, number>>({});
  useJacket(symbol);

  const { data: symbols = NONE } = useQuery({
    queryKey: ["symbols"],
    queryFn: api.symbols,
    staleTime: 60 * 60 * 1000,
  });
  const onTrade = useCallback((t: TradeFrame) => {
    pit.current?.trade(t.symbol, t.time, t.price, t.price > (previous.current[t.symbol] ?? t.price));
    previous.current[t.symbol] = t.price;
  }, []);
  const { status, latestBySymbol, series } = useLiveTrades("ALL", onTrade);
  const now = useNowSeconds();

  // The header points at the terminal once it comes into view.
  useEffect(() => {
    const header = document.getElementById("site-header");
    const inView = ScrollTrigger.create({
      trigger: "#terminal",
      start: "top bottom",
      end: "max",
      onToggle: (s) => {
        header?.querySelectorAll("nav a").forEach((a, i) => {
          if (i === Number(s.isActive)) a.setAttribute("aria-current", "page");
          else a.removeAttribute("aria-current");
        });
      },
    });
    return () => {
      inView.kill();
      header?.querySelectorAll("nav a")[1]?.removeAttribute("aria-current");
    };
  }, []);

  const prices: Record<string, number | undefined> = {};
  const lastTradeAt: Record<string, number | undefined> = {};
  for (const [sym, pts] of Object.entries(series)) {
    prices[sym] = pts.at(-1)?.value;
    lastTradeAt[sym] = pts.at(-1)?.time;
  }

  const meta = symbols.find((s) => s.symbol === symbol);
  const newest = useLiveWindow(symbol, series[symbol] ?? []).data.at(-1); // seeded or streamed
  // Settled together with its symbol, so a new coin never shows the old coin's price.
  const settled = useSettled({ symbol, price: prices[symbol] ?? newest?.value ?? latestBySymbol[symbol]?.close });
  const price = settled.symbol === symbol ? settled.price : (prices[symbol] ?? newest?.value);
  const { pct, window } = useChange(symbol, price);

  return (
    <>
      <PitStory
        pit={pit}
        symbols={symbols}
        symbol={symbol}
        onSelect={setSymbol}
        price={price}
        prices={prices}
        status={status}
        lastTradeAt={newest?.time}
        now={now}
      />

      <div id="terminal" className="sheet relative z-10 scroll-mt-14">
        <div className="mx-auto grid w-full max-w-[1560px] grid-cols-1 px-[var(--gutter)] py-10 lg:grid-cols-[minmax(0,1fr)_370px] lg:grid-rows-[auto_1fr] lg:gap-x-14 lg:py-16">
          <div className="stub lg:col-start-2 lg:row-start-1">
            <Watchlist
              symbols={symbols}
              prices={prices}
              lastTradeAt={lastTradeAt}
              now={now}
              selected={symbol}
              onSelect={setSymbol}
            />
          </div>

          <section aria-label={`${symbol} live price and candles`} className="min-w-0 space-y-10 pt-8 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:pt-0">
            <PriceHero
              name={meta?.name ?? symbol}
              symbol={symbol}
              as="h2"
              price={price}
              change={pct}
              changeLabel={window === "24h" ? "24 h" : "past hour"}
              provenance={
                <LiveProvenance status={status} symbol={symbol} lastTradeAt={newest?.time} now={now} />
              }
              aside={
                meta && (
                  <Link href={`/coins/${meta.slug}`} className="pill pill-sm pill-quiet">
                    All about {meta.name}
                    <ArrowRight size={14} strokeWidth={2} aria-hidden />
                  </Link>
                )
              }
            />
            <LivePriceChart symbol={symbol} points={series[symbol] ?? []} height={220} />
            <PriceChart symbol={symbol} liveCandle={latestBySymbol[symbol]} height={340} />
            <CandleTable symbol={symbol} />
          </section>

          <aside className="stub space-y-12 pt-12 lg:col-start-2 lg:row-start-2">
            <StatsPanel symbol={symbol} />
            <AlertsFeed symbol={symbol} />
          </aside>
        </div>
      </div>
    </>
  );
}
