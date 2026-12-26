"use client";

import { useEffect, useRef } from "react";
import NumberFlow from "@number-flow/react";
import { useQueries, useQuery } from "@tanstack/react-query";
import gsap from "gsap";
import { ArrowDown } from "lucide-react";
import { digitsFor, LiveProvenance, ROLL } from "@/components/coin/PriceHero";
import { changeFrom, hourCandlesQuery, trendingQuery } from "@/components/ticker/Watchlist";
import { Change } from "@/components/ui/change";
import { api } from "@/lib/api";
import { fmtUsd } from "@/lib/format";
import { JACKETS, STEP_CAPACITY, STEPS } from "@/lib/jackets";
import type { SymbolMeta } from "@/lib/types";
import type { WsStatus } from "@/lib/ws";
import { PitStage, type PitHandle } from "./PitStage";

/** Width of a price in ems of the display face, so it can span the page exactly. */
const widthOf = (text: string) => [...text].reduce((w, c) => w + (/\d/.test(c) ? 0.48 : c === "$" ? 0.45 : 0.21), 0);

/** Words are separate boxes so each headline can arrive in its own way. */
const words = (text: string) => text.split(" ").flatMap((w, i) => [i ? " " : "", <span key={i} className="inline-block">{w}</span>]);

/** Stands in for the camera ride when there is none. The files in public/pit are renders of this scene. */
function Still({ name, alt }: { name: string; alt: string }) {
  return (
    <figure className="hidden max-md:mt-8 md:col-start-2 md:row-span-2 md:row-start-1 still:block">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/pit/${name}.webp`} alt={alt} loading="lazy" width={1200} height={800} className="cut h-auto w-full bg-[#dad5cb] [--cut:28px]" />
      <figcaption className="caption mt-2">A still of the model, not live.</figcaption>
    </figure>
  );
}

/**
 * The first screen and the ride through it. The 3D is not decoration: figures
 * come from trade counts and live trades, candles from our own 1m candles.
 */
export function PitStory({
  pit, symbols, symbol, onSelect, price, prices, status, lastTradeAt, now,
}: {
  pit: React.RefObject<PitHandle | null>;
  symbols: SymbolMeta[];
  symbol: string;
  onSelect: (symbol: string) => void;
  price: number | undefined;
  prices: Record<string, number | undefined>;
  status: WsStatus;
  lastTradeAt: number | undefined;
  now: number;
}) {
  const story = useRef<HTMLElement>(null);
  const coins = useRef<HTMLUListElement>(null);
  const hours = useQueries({ queries: symbols.map((s) => hourCandlesQuery(s.symbol)) });
  const trending = useQuery(trendingQuery);
  // The minute in progress has no candle yet, and the one before may not, so their crowds come from raw trades.
  const recent = useQueries({
    queries: symbols.map((s) => ({
      queryKey: ["trades", s.symbol, 120],
      queryFn: () => api.trades(s.symbol, 120),
      staleTime: Infinity,
      retry: 0,
    })),
  });

  const filled = hours.map((h) => h.dataUpdatedAt).join();
  useEffect(() => {
    symbols.forEach((s, i) => {
      const list = (hours[i].data ?? []).map((c) => ({ ...c, minute: Date.parse(c.window_start) / 60_000 }));
      for (const c of list) pit.current?.fill(s.symbol, c.minute, c.trade_count);
      pit.current?.candles(
        s.symbol,
        list.map((c) => ({ minute: c.minute, open: c.open_price, high: c.high_price, low: c.low_price, close: c.close_price })),
      );
    });
    // `filled` changes exactly when new candles arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filled, symbols]);

  const seeded = recent.map((r) => r.dataUpdatedAt).join();
  const done = useRef(new Set<string>());
  useEffect(() => {
    symbols.forEach((s, i) => {
      if (!recent[i].data || done.current.has(s.symbol)) return;
      done.current.add(s.symbol);
      pit.current?.seed(s.symbol, recent[i].data!);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seeded, symbols]);

  // Coins arrive once, as a row being called.
  useEffect(() => {
    if (!symbols.length || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const tween = gsap.from(coins.current!.children, { yPercent: 110, duration: 0.9, stagger: 0.05, ease: "expo.out", clearProps: "transform" });
    return () => void tween.revert();
  }, [symbols]);

  const i = symbols.findIndex((s) => s.symbol === symbol);
  const name = symbols[i]?.name ?? symbol;
  const hour = hours[i]?.data;
  const { pct, window: span } = changeFrom(symbol, price, hour, trending.data);
  const since = now / 60 - STEPS;
  const crowd = (hour ?? []).filter((c) => Date.parse(c.window_start) / 60_000 > since).reduce((n, c) => n + c.trade_count, 0);
  const d = price === undefined ? 2 : digitsFor(price);
  const text = price === undefined ? "$00,000.00" : price.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: d, maximumFractionDigits: d });

  return (
    <section ref={story} className="story on-ground -mt-14" aria-label="The live trading pit">
      <div className="story-stage">
        <div data-hero className="absolute inset-x-0 top-14 px-[var(--gutter)]" style={{ "--fit": widthOf(text) } as React.CSSProperties}>
          <h1 className="sr-only">{`${name} live price`}</h1>
          <p className="display num giant whitespace-nowrap" aria-live="off">
            {price === undefined ? (
              <span className="opacity-20" aria-label="Loading price">$--,---.--</span>
            ) : (
              <NumberFlow
                value={price}
                format={{ style: "currency", currency: "USD", minimumFractionDigits: d, maximumFractionDigits: d }}
                willChange
                transformTiming={ROLL}
                spinTiming={ROLL}
              />
            )}
          </p>
        </div>

        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/pit/above.webp" alt="A still of the trading pit model from above, one coloured side per coin." loading="lazy"
          className="absolute inset-x-0 top-[39svh] mx-auto hidden h-[42svh] w-full object-contain [[data-webgl=off]_&]:block" />
        <PitStage ref={pit} story={story} symbol={symbol} onPick={onSelect} />

        <div data-hero className="hero-foot pointer-events-none absolute inset-x-0 bottom-[calc(var(--stage)-100svh)] flex flex-col">
          <div className="flex items-end justify-between gap-6 px-[var(--gutter)] pb-4">
            <div className="max-w-[15rem] lg:max-xl:max-w-[11rem]">
              <p className="font-display text-3xl leading-none font-extrabold sm:text-4xl">{name}</p>
              <p className="mt-1.5 flex items-center gap-2 text-base font-medium">
                <Change value={pct} plain iconSize={18}>
                  {pct === null ? "—" : `${Math.abs(pct).toFixed(2)}%`}
                </Change>
                {span === "24h" ? "in 24 hours" : "in the past hour"}
              </p>
              <p className="caption mt-2 flex items-start gap-2">
                <LiveProvenance status={status} symbol={symbol} lastTradeAt={lastTradeAt} now={now} />
              </p>
            </div>
            <div className="hidden max-w-[15rem] text-right sm:block">
              <p className="text-base font-medium lg:max-xl:hidden [[data-webgl=off]_&]:hidden">Every figure is a real trade.</p>
              <a href="#terminal" className="pill pointer-events-auto mt-3">
                Open the terminal <ArrowDown size={16} strokeWidth={2.25} aria-hidden />
              </a>
            </div>
          </div>

          <ul ref={coins} className="scroll-x pointer-events-auto flex min-h-[6.25rem] gap-1.5 overflow-y-hidden bg-ground px-[var(--gutter)] py-4 lg:border-t-2 lg:border-on-ground" aria-label="Choose a coin">
            {symbols.map((s, k) => {
              const p = prices[s.symbol] ?? hours[k]?.data?.[0]?.close_price;
              const active = s.symbol === symbol;
              return (
                <li key={s.symbol} className="min-w-32 flex-1">
                  <button
                    type="button"
                    aria-pressed={active}
                    aria-label={`${s.name}, ${fmtUsd(p)}`}
                    onClick={() => onSelect(s.symbol)}
                    className="cut group flex h-full w-full items-center justify-between gap-2 border-2 px-3 py-2 text-left transition-colors"
                    style={{
                      borderColor: "var(--on-ground)",
                      background: active ? "var(--on-ground)" : "var(--ground)",
                      color: active ? "var(--ground)" : "var(--on-ground)",
                    }}
                  >
                    <span>
                      <span className="font-display block text-2xl leading-none font-extrabold">{s.symbol}</span>
                      <span className="num mt-1 block text-[13px] leading-none">{fmtUsd(p)}</span>
                    </span>
                    <span
                      className="size-5 flex-none transition-transform duration-300 group-hover:rotate-45"
                      style={{
                        background: JACKETS[s.symbol]?.day,
                        clipPath: "polygon(30% 0, 70% 0, 100% 30%, 100% 70%, 70% 100%, 30% 100%, 0 70%, 0 30%)",
                      }}
                      aria-hidden
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <div data-chapter="1" className="chapter">
          <h2 className="display">{words("Every figure is a trade")}</h2>
          <p>
            One drops in the moment Coinbase reports it, with an arm up if the price ticked up. Older
            minutes reach us as a count, so their arms stay down.
            {` A step holds ${STEP_CAPACITY}, so a busy minute fills it.`}
            {crowd > 0 && ` ${name} traded ${crowd.toLocaleString()} times in the last ${STEPS} minutes.`}
          </p>
          <Still name="floor" alt="Model figures in coloured jackets standing on the steps of the pit, some with an arm raised." />
        </div>
        <div data-chapter="2" className="chapter chapter-side">
          <h2 className="display">{words("Every step is a minute")}</h2>
          <p>
            When a minute closes, the whole crowd takes one step back and Flink seals it into a candle. Duplicates are
            dropped, and a trade up to 2 seconds out of order still lands on the right step.
          </p>
          <Still name="above" alt="The pit from above: an octagon with one coloured side per coin and ten steps on each side." />
        </div>
        <div data-chapter="3" className="chapter">
          <h2 className="display">{words("One side is a chart")}</h2>
          <p>
            {`Lay the steps flat and the last ${STEPS} minutes of ${name} stand up as candles. White closed higher, black closed lower, and the last one is still moving. The rest of the page is that chart, at work.`}
          </p>
          <Still name="chart" alt="Ten black and white candles standing on the flattened steps of one side." />
        </div>
      </div>
    </section>
  );
}
