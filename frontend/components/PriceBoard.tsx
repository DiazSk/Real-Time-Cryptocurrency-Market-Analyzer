"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { fetchYear } from "@/lib/actions";
import { type ChartView, drawChart, drawLine, glide, glideFrom, pad, plotOf, settle } from "@/lib/chart";
import { bySymbol } from "@/lib/coins";
import * as feed from "@/lib/feed";
import { clock, date, localDate, usd } from "@/lib/format";
import { gsap } from "@/lib/motion";
import css from "./site.module.css";

const RANGES = [["Live", "live"], ["1m", 1], ["5m", 5], ["15m", 15], ["1h", 60], ["7 days", "week"], ["1 year", "year"]] as const;
type Range = (typeof RANGES)[number][1];
type Point = { t: number; v: number };
const LIVE_SECONDS = 90;

/** The coin page's chart. `s` is set for the coins our pipeline follows; the rest have CoinGecko's week and year only. */
export function PriceBoard({ id, s, week, updated, now }: { id: string; s?: string; week: number[]; updated?: string; now: number }) {
  const hasWeek = week.length > 1;
  const [range, setRange] = useState<Range>(s ? "live" : "week");
  const [year, setYear] = useState<Point[] | "loading" | "none" | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef({ range, week, year, now, asked: range, hover: null as null | { x: number; y: number } });
  useLayoutEffect(() => { Object.assign(live.current, { range, week, year, now }); });

  const choose = async (r: Range) => {
    live.current.asked = r;
    if (!Array.isArray(year)) {
      setYear(r === "year" ? "loading" : null);
      if (r === "year") {
        const answer = await fetchYear(id).catch(() => null), wanted = live.current.asked === "year";
        if (answer?.length) setYear(answer);
        else if (wanted) setYear("none");
        if (!wanted || !answer?.length) return; // another range was chosen meanwhile, or there is nothing to show
      }
    }
    if (s && typeof r === "number") feed.watchLonger(s, r);
    setRange(r);
  };

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const view: ChartView = { lo: 0, hi: 0, key: "" }, eased = glideFrom(), end = Date.parse(updated ?? "") || Date.now();
    const loop = () => {
      const c = el.getBoundingClientRect();
      if (c.bottom < 0 || c.top > innerHeight) return;
      const { range, hover, week, year, now: price } = live.current, at = Date.now(), start = at - LIVE_SECONDS * 1000;
      if (typeof range === "number") {
        const n = Math.max(24, Math.min(96, Math.round(plotOf(c.width, c.height).w / (c.width < 700 ? 9 : 12))));
        const bars = feed.hasLonger(s!, range) ? feed.grouped(s!, range, n) : [];
        if (!bars.length) return el.getContext("2d")!.clearRect(0, 0, el.width, el.height);
        const list = glide(eased, pad(bars, n, range), `${range}/${n}`), traded = list.filter((b) => b.trades);
        settle(view, Math.min(...traded.map((b) => b.low)), Math.max(...traded.map((b) => b.high)), String(range));
        return drawChart(el, c.width, c.height, list, view, { hover, moves: feed.moves(s!) }, range, eased.slide);
      }
      let points: Point[];
      if (range === "live") {
        const recent = feed.trades(s!), n = recent.findIndex((t) => t.at < start);
        points = recent.slice(0, n < 0 ? undefined : n + 1).reverse().map((t) => ({ t: t.at, v: t.price }));
        if (!points.length && price) points = [{ t: start, v: price }]; // nobody has traded for a while
      } else if (range === "week") points = [...week.map((v, i) => ({ t: end - (1 - i / (week.length - 1)) * 7 * 86_400_000, v })), { t: at, v: price }];
      else points = Array.isArray(year) ? [...year.filter((p) => p.t < at), { t: at, v: price }] : [];
      if (!points.length) return el.getContext("2d")!.clearRect(0, 0, el.width, el.height);
      settle(view, Math.min(...points.map((p) => p.v)), Math.max(...points.map((p) => p.v)), range);
      const isLive = range === "live";
      drawLine(el, c.width, c.height, points, isLive ? [start, at] : [points[0].t, at], view, hover,
        (t) => (isLive ? clock(t) : range === "week" ? `${localDate(t)}, ${clock(t, false)}` : date(t, true)), (t) => (isLive ? clock(t) : range === "week" ? localDate(t) : date(t)),
        isLive, isLive ? bySymbol(s!).color : undefined); // over 90 seconds, red or green would flip with every trade
    };
    gsap.ticker.add(loop);
    return () => gsap.ticker.remove(loop);
  }, [s, updated]);

  const note =
    year === "loading" ? "Fetching a year of prices"
    : year === "none" ? "CoinGecko has no one-year history to show right now"
    : range === "live" ? `Every trade in the last ${LIVE_SECONDS} seconds`
    : typeof range === "number" ? "Built from Coinbase trades by our pipeline"
    : `${range === "year" ? "Daily" : "Hourly"} prices from CoinGecko`;
  if (!s && !hasWeek) return <section id="price" className={css.board}><p>CoinGecko has no price history for this coin yet.</p></section>;
  return (
    <section id="price" className={css.board}>
      <div className={css.ranges}>
        <div role="group" aria-label="Chart range">
          {RANGES.filter(([, r]) => (r === "week" || r === "year" ? hasWeek : s)).map(([label, r]) => <button key={r} aria-pressed={r === range} onClick={() => choose(r)}>{label}</button>)}
        </div>
        <p><span data-plain role="status">{note}</span>{typeof range === "number" && <><span data-key="avg">Average price in view</span><span data-key="move">Unusual move</span></>}</p>
      </div>
      <canvas
        ref={canvas}
        role="img"
        aria-label={`Price chart, now ${now ? usd(now) : "loading"}`}
        onPointerMove={(e) => { const c = e.currentTarget.getBoundingClientRect(); live.current.hover = { x: e.clientX - c.left, y: e.clientY - c.top }; }}
        onPointerLeave={() => { live.current.hover = null; }}
      />
    </section>
  );
}
