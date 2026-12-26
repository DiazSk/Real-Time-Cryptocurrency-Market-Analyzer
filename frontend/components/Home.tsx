"use client";

import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Move, Overview } from "@/lib/api";
import { type ChartView, drawChart, glide, glideFrom, pad, plotOf, settle } from "@/lib/chart";
import { bySymbol, COINS } from "@/lib/coins";
import * as feed from "@/lib/feed";
import { busyWord, clock, count, date, dollars, hh, jumpyWord, percent, price, short, times } from "@/lib/format";
import { calm, growBars, gsap, jumpTo, ScrollTrigger } from "@/lib/motion";
import type { Stage } from "@/lib/scene";
import { hourName, type Pattern, rhythm, usualHour } from "@/lib/week";
import { Dial, Logo, Pulse, Spark, tone } from "./bits";
import css from "./site.module.css";
import { CoinLink, place } from "./Travel";
import { useHour, WeekField } from "./WeekField";

const FRAMES = [["1m", 1], ["5m", 5], ["15m", 15], ["1h", 60]] as const;
const candles = (plotWidth: number, page: number) => Math.max(24, Math.min(88, Math.round(plotWidth / (page < 700 ? 9 : 11))));
const SORTS = {
  "Biggest move": (s: string) => Math.abs(feed.hourChange(s) ?? 0),
  Busiest: (s: string) => feed.reading(s)?.busy ?? 0,
  "Most restless": (s: string) => feed.reading(s)?.jumpy ?? 0,
};

const MoveRow = ({ m }: { m: Move }) => (
  <li>
    <time>{clock(m.t * 1000, false)}</time>
    <b className={tone(m.pct)}>{m.pct > 0 ? "Jumped" : "Dropped"} {percent(m.pct)}</b>
    <span>{times(m.times)} the usual size</span>
  </li>
);

export function Home({ first, week, wider }: { first: Overview | null; week: Pattern; wider: ReactNode }) {
  feed.seed(first);
  feed.useMarket();
  const [s, setCoin] = useState(() => place.s);
  const [frame, setFrame] = useState(1);
  const [ready, setReady] = useState(false); // the live view is on screen
  const [sort, setSort] = useState<keyof typeof SORTS>("Biggest move");
  const coin = bySymbol(s);
  const now = feed.priceOf(s);
  const show = (n: number | undefined) => (n ? price(n, now) : "–");
  const moves = feed.moves(s);

  const root = useRef<HTMLDivElement>(null);
  const story = useRef<HTMLElement>(null);
  const pin = useRef<HTMLDivElement>(null);
  const stageCanvas = useRef<HTMLCanvasElement>(null);
  const chartCanvas = useRef<HTMLCanvasElement>(null);
  const tag = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const live = useRef({ s, frame, moves, hover: null as null | { x: number; y: number } });
  useLayoutEffect(() => { Object.assign(live.current, { s, frame, moves }); });

  useEffect(() => {
    place.s = s;
    feed.watch(s);
    stage.current?.light(coin.color);
    const on = strip.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (on) strip.current!.scrollTo({ left: on.offsetLeft - 60, behavior: "smooth" });
  }, [s, coin.color]);
  useEffect(() => { feed.watchLonger(s, frame); }, [s, frame]);

  useEffect(() => {
    const still = calm(), stop = new AbortController();
    let dead = false;
    import("@/lib/scene").then(({ createStage }) => {
      if (dead) return;
      try { stage.current = createStage(stageCanvas.current!); } catch { return; } // no 3D graphics: the still picture stays
      stage.current.light(bySymbol(live.current.s).color);
      W = 0;
    });

    const at = { p: 0 };
    let open = false, W = 0, H = 0, mx = 0, my = 0, tx = 0, ty = 0;
    const ctx = gsap.context(() => {
      gsap.timeline({
        defaults: { ease: "none" },
        scrollTrigger: { trigger: story.current, start: "top top", end: "bottom bottom", scrub: still ? true : 0.4 },
      })
        .to(at, { p: 0.5, duration: 2.6 }, 0.4)
        .to(at, { p: 1, duration: 3.4 }, 4.1)
        .to("[data-still]", { autoAlpha: 0, duration: 1 }, 0.3)
        .to("[data-hero]", { yPercent: -12, autoAlpha: 0, duration: 0.5, ease: "power1.in" }, 0.05) // gone before the candles come closer
        .fromTo("[data-minute]", { autoAlpha: 0, y: 40 }, { autoAlpha: 1, y: 0, duration: 0.8, stagger: 0.15, ease: "power3.out" }, 2)
        .to("[data-minute]", { autoAlpha: 0, y: -30, duration: 0.6, ease: "power2.in" }, 4.1)
        .fromTo("[data-panel]", { autoAlpha: 0, y: 28 }, { autoAlpha: 1, y: 0, duration: 0.8, stagger: 0.12, ease: "power3.out" }, 6.5)
        .to({}, { duration: 1.2 }, 7.7);
      growBars();
    }, root);

    const view: ChartView = { lo: 0, hi: 0, key: "" }, eased = glideFrom();
    addEventListener("pointermove", (e) => { tx = (e.clientX / innerWidth) * 2 - 1; ty = (e.clientY / innerHeight) * 2 - 1; }, stop);
    const loop = () => {
      if (!pin.current) return; // leaving
      const box = pin.current.getBoundingClientRect(), ch = chartCanvas.current!;
      if (box.bottom < 0) { if (!open) { open = true; setReady(true); } return; } // scrolled past: rest
      const p = still ? Math.round(at.p) : at.p;
      if (p > 0.97 !== open) { open = p > 0.97; setReady(open); }
      const { s, frame: minutes } = live.current;
      const c = ch.getBoundingClientRect(), plot = plotOf(c.width, c.height), n = candles(plot.w, box.width);
      const bars = feed.hasLonger(s, minutes) ? feed.grouped(s, minutes, n) : [];
      const flat = stage.current ? Math.min(1, Math.max(0, (p - 0.94) / 0.055)) : 1;
      if (!bars.length) { // on its way: the 3D picture holds, the flat chart shows nothing rather than another coin
        if (flat) ch.getContext("2d")!.clearRect(0, 0, ch.width, ch.height);
        return;
      }
      if (box.width !== W || box.height !== H) { W = box.width; H = box.height; stage.current?.resize(W, H); }
      const key = `${s}${minutes}${n}`;
      const list = glide(eased, pad(bars, n), key), traded = list.filter((b) => b.trades);
      settle(view, Math.min(...traded.map((b) => b.low)), Math.max(...traded.map((b) => b.high)), key);
      mx += (tx - mx) * 0.05; my += (ty - my) * 0.05;
      if (stage.current && p < 0.999) {
        // Layout position, not the animated one, so the 3D candles aim for where the panel will end up.
        const shift = Number(gsap.getProperty(ch.closest("[data-panel]"), "y")) || 0;
        const rect = { x: c.left - box.left + plot.x, y: c.top - box.top - shift + plot.y, w: plot.w, h: plot.h };
        const spot = stage.current.draw(list, view.lo, view.hi, rect, p, still ? 0 : mx, still ? 0 : my, eased.slide);
        tag.current!.style.transform = `translate(${spot.x}px, ${spot.y}px)`;
      }
      stageCanvas.current!.style.opacity = String(stage.current ? 1 - flat : 0);
      ch.style.opacity = String(flat);
      if (flat) drawChart(ch, c.width, c.height, list, view, live.current, minutes, eased.slide);
    };
    gsap.ticker.add(loop);
    // Coming back from a coin: land where you left. The sections from CoinGecko may need a moment to get their height back.
    let wait: ReturnType<typeof setTimeout>;
    if (place.y) {
      const y = place.y, until = Date.now() + 2000;
      const back = () => {
        ScrollTrigger.refresh();
        jumpTo(y);
        ScrollTrigger.update();
        if (Math.abs(scrollY - y) > 2 && Date.now() < until) wait = setTimeout(back, 100);
      };
      back();
      place.y = 0;
    }
    return () => {
      dead = true;
      stop.abort();
      clearTimeout(wait);
      gsap.ticker.remove(loop);
      ctx.revert();
      stage.current?.dispose();
      stage.current = null;
    };
  }, []);

  const bar = feed.lastBar(s), today = feed.today(s), range = feed.dayRange(s), r = feed.reading(s);
  const day = feed.dayChange(s), hour = feed.hourChange(s), hours = feed.hoursCovered();
  const recent = feed.trades(s).slice(0, 60);
  const paid = recent.reduce((n, t) => n + t.usd, 0);
  const buying = Math.round((recent.reduce((n, t) => n + (t.buy ? t.usd : 0), 0) / paid) * 100);
  const biggest = Math.max(...recent.slice(0, 26).map((t) => t.usd));
  const hourNow = useHour();
  const { peak, low, ratio } = rhythm(week);
  const most = Math.max(...week.hours.flat());
  const minute = feed.asOf();
  // The order settles once a minute and when the sort changes, so rows don't jump about while you read.
  const order = useMemo(() => [...COINS].sort((a, b) => SORTS[sort](b.s) - SORTS[sort](a.s)), [sort, minute]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={root} className={css.page} style={{ "--coin": coin.color } as React.CSSProperties}>
      <header className={css.nav} data-solid={ready || undefined}>
        <a href="#top" className={css.brand}>Crypto Market Analyzer</a>
        <nav aria-label="Sections">
          <a href="#live">Live</a>
          <a href="#markets">Markets</a>
          <a href="#wider" data-wide>Wider market</a>
          <a href="#patterns">Patterns</a>
        </nav>
        <Pulse><b>{count(COINS.reduce((n, c) => n + (feed.today(c.s)?.last_minute_trades ?? 0), 0))}</b> trades in the last minute</Pulse>
      </header>

      <main>
        <section ref={story} id="top" className={css.story}>
          <span id="live" className={css.anchor} />
          <div ref={pin} className={css.pin}>
            {/* Seen until the 3D chart draws its first frame, and instead of it on a device without 3D graphics. */}
            <picture data-still>
              <source media="(max-width: 720px)" srcSet="/still-tall.jpg" />
              { }
              <img className={css.still} src="/still-wide.jpg" alt="" fetchPriority="high" />
            </picture>
            <canvas ref={stageCanvas} className={css.stage} aria-hidden="true" />

            <div className={css.hero}>
              <h1 data-hero><span className={css.rise}>Every trade,<br />as it happens.</span></h1>
              <div data-hero className={css.lead}>
                <p className={css.rise} style={{ "--i": 1 } as React.CSSProperties}>Eight coins, measured live from every trade on Coinbase, and explained in plain words.</p>
                <a href="#live" className={css.primary}>See the market</a>
              </div>
              <div data-hero className={css.picker} role="group" aria-label="Choose a coin">
                {COINS.map((c) => (
                  <button key={c.s} aria-pressed={c.s === s} aria-label={c.name} onClick={() => setCoin(c.s)}><Logo src={c.icon} size={28} /></button>
                ))}
              </div>
              <p data-hero className={css.quote}><Logo src={coin.icon} size={28} /><span>{coin.name}</span><b>{show(now)}</b>{hour !== null && <i className={tone(hour)}>{percent(hour)} in an hour</i>}</p>
            </div>

            <div ref={tag} className={css.tag} aria-hidden="true"><span data-minute>{show(now)}</span></div>
            <div className={css.minute}>
              <h2 data-minute>This candle is still being drawn.</h2>
              <p data-minute>It opened at {show(bar?.open)} and has moved with {count(bar?.trades ?? 0)} {bar?.trades === 1 ? "trade" : "trades"} since. When the minute ends, the next one starts.</p>
            </div>

            <div className={css.live} inert={!ready}>
              <div data-panel ref={strip} className={css.strip} role="group" aria-label="Coin">
                {COINS.map((c) => {
                  const d = feed.dayChange(c.s);
                  return <button key={c.s} aria-pressed={c.s === s} onClick={() => setCoin(c.s)}><Logo src={c.icon} size={20} /><b>{c.s}</b><i className={tone(d)}>{percent(d)}</i></button>;
                })}
              </div>
              <div data-panel className={css.head}>
                <Logo src={coin.icon} size={36} />
                <h2>{coin.name}<small>{s} in US dollars</small></h2>
                <strong>{show(now)}</strong>
                <dl>
                  <div><dt>24 hours</dt><dd className={tone(day)}>{percent(day)}</dd></div>
                  <div><dt>{hours}-hour high</dt><dd>{show(range?.high)}</dd></div>
                  <div><dt>{hours}-hour low</dt><dd>{show(range?.low)}</dd></div>
                  <div data-wide><dt>Traded, {hours} h</dt><dd>{today ? short(today.quote_volume_24h) : "–"}</dd></div>
                </dl>
                <CoinLink coin={coin} className={css.more} onClick={() => { place.y = scrollY; }} aria-label={`Everything about ${coin.name}`}>More<span>&nbsp;about {coin.name}</span></CoinLink>
              </div>

              <div data-panel className={css.chart}>
                <div className={css.frames} role="group" aria-label="Candle length">
                  {FRAMES.map(([label, m]) => <button key={m} aria-pressed={frame === m} onClick={() => setFrame(m)}>{label}</button>)}
                  <p><span data-key="avg">Average price in view</span><span data-key="move">Unusual move</span></p>
                </div>
                <canvas
                  ref={chartCanvas}
                  role="img"
                  aria-label={`${coin.name} candles, now ${show(now)}`}
                  onPointerMove={(e) => { const c = e.currentTarget.getBoundingClientRect(); live.current.hover = { x: e.clientX - c.left, y: e.clientY - c.top }; }}
                  onPointerLeave={() => { live.current.hover = null; }}
                />
                {!bar && <p className={css.wait}>{feed.isLoaded(s) ? `Waiting for the first ${coin.name} trade.` : feed.health() === "down" ? "The live feed isn't answering. This fills in as soon as it does." : "Loading the last hours of candles."}</p>}
              </div>

              <div data-panel className={css.tape}>
                <h3>Trades</h3>
                {recent.length > 0 && (
                  <div className={css.balance} style={{ "--buy": `${buying}%` } as React.CSSProperties}>
                    <span className={css.up}>{buying}% buying</span><span className={css.down}>{100 - buying}% selling</span><i />
                  </div>
                )}
                <ol>
                  {recent.slice(0, 26).map((t) => (
                    <li key={t.id} className={t.buy ? css.up : css.down} style={{ "--w": `${(t.usd / biggest) * 100}%` } as React.CSSProperties}>
                      <b>{price(t.price, now)}</b><span>{dollars(t.usd)}</span><time>{clock(t.at)}</time>
                    </li>
                  ))}
                </ol>
              </div>

              <div data-panel className={css.reading}>
                {r ? (
                  <>
                    <h3>{coin.name} is {busyWord(r.busy)}, and {jumpyWord(r.jumpy)}.</h3>
                    <div>
                      <p><b>{count(r.trades)} trades</b> in the last full minute. Over the past hour it averaged {count(r.usual)}.</p>
                      <Dial value={r.busy} low="Quiet" high="Busy" />
                    </div>
                    <div>
                      <p>The last hour&apos;s price swings are <b>{times(r.jumpy)}</b> the size of its normal swings today.</p>
                      <Dial value={r.jumpy} low="Calm" high="Restless" />
                    </div>
                    <div>
                      <p>The price is <b className={tone(r.gap)}>{Math.abs(r.gap).toFixed(2)}% {r.gap >= 0 ? "above" : "below"}</b> the {price(r.average, now)} people paid on average over {hours} hours.</p>
                    </div>
                  </>
                ) : <h3>{today ? `Learning what's usual for ${coin.name}. This takes about an hour of trades.` : "Waiting for the first full minute."}</h3>}
                {hourNow !== null && (
                  <a href="#patterns" className={css.today}>
                    <span>{hourName(hourNow)} is {usualHour(week, hourNow)}.</span>
                    <span className={css.bars} aria-hidden="true">{week.hours[Math.floor(hourNow / 24)].map((v, h) => <i key={h} data-now={h === hourNow % 24 || undefined} style={{ height: `${(v / most) * 100}%` }} />)}</span>
                    <small aria-hidden="true"><i>00:00</i><i>06:00</i><i>12:00</i><i>18:00</i><i>24:00</i></small>
                  </a>
                )}
              </div>

              <div data-panel className={css.moves}>
                <h3>Unusual moves, last 24 hours</h3>
                {moves.length ? <ul>{moves.slice(0, 6).map((m) => <MoveRow key={m.t} m={m} />)}</ul> : <p>{feed.isLoaded(s) ? `None. ${coin.name} hasn't made a sudden move.` : ""}</p>}
              </div>
            </div>
          </div>
        </section>

        <section id="markets" className={css.markets}>
          <div className={css.top}>
            <h2>Eight markets, side by side</h2>
            <div role="group" aria-label="Sort by">
              {(Object.keys(SORTS) as (keyof typeof SORTS)[]).map((k) => <button key={k} aria-pressed={k === sort} onClick={() => setSort(k)}>{k}</button>)}
            </div>
          </div>
          <ul>
            {order.map((c) => {
              const h = feed.hourChange(c.s), q = feed.reading(c.s), n = feed.priceOf(c.s);
              return (
                <li key={c.s} style={{ "--coin": c.color } as React.CSSProperties}>
                  <CoinLink coin={c} onClick={() => { place.y = scrollY; }}>
                    <Logo src={c.icon} size={40} /><b>{c.name}<small>{c.s}</small></b><Spark values={feed.today(c.s)?.last_hour ?? []} change={h} />
                    <span className={css.fact}>{q && <><b>{times(q.busy)}</b> usual trades</>}</span>
                    <span className={css.fact}>{q && <><b>{times(q.jumpy)}</b> usual swings</>}</span>
                    <strong>{n ? price(n) : "–"}<i className={tone(h)}>{h === null ? "" : `${percent(h)} in an hour`}</i></strong>
                  </CoinLink>
                </li>
              );
            })}
          </ul>
        </section>

        {wider}

        <section id="patterns" className={css.patterns}>
          <h2>The market wakes up at {hh(peak)} UTC</h2>
          <p>Each bar is one hour of the week. The taller it is, the more prices moved.{peak >= 13 && peak <= 15 && " The peak comes around the time US stock markets open."} On average, it moves {ratio.toFixed(1)} times as much as the quietest hour, {hh(low)}.</p>
          <WeekField week={week} />
          <small>Measured across all eight coins from {date(Date.parse(week.from), true)} to {date(Date.parse(week.to), true)}. A bar that stands alone is usually a single event, not a pattern.</small>
        </section>

        <section id="findings" className={css.findings}>
          <h2>What 911,000 minutes of prices showed</h2>
          <article>
            <div>
              <h3>Restless hours follow restless hours</h3>
              <p>If a coin swung a lot this hour, the next hour is likely to be the same. That held for all eight coins.</p>
            </div>
            <figure>
              <div className={css.scale}><i data-grow style={{ width: "76%" }} /></div>
              <figcaption><b>0.76</b> link between one hour and the next, where 0 is none and 1 is perfect</figcaption>
            </figure>
          </article>
          <article>
            <div>
              <h3>Sudden moves run out of steam slightly more often</h3>
              <p>Fifteen minutes after a sudden jump or drop, the price was less often still going the same way than after an ordinary minute. The average move back was too small to measure.</p>
            </div>
            <figure>
              <div className={css.scale}><i data-grow style={{ width: "45.2%" }} /></div>
              <figcaption><b>45.2%</b> kept going after a sudden move</figcaption>
              <div className={css.scale}><i data-grow data-plain style={{ width: "49.5%" }} /></div>
              <figcaption><b>49.5%</b> kept going after an ordinary minute</figcaption>
            </figure>
          </article>
          <article>
            <div>
              <h3>These candles match the exchange&apos;s own</h3>
              <p>Built from raw trades, then checked against Coinbase&apos;s official candles for Bitcoin, Ethereum, Solana and XRP.</p>
            </div>
            <figure>
              <div className={css.scale}><i data-grow style={{ width: "99.5%" }} /></div>
              <figcaption><b>99.5% to 100%</b> of closing prices agreed, over about 184 minutes for each coin</figcaption>
            </figure>
          </article>
          <footer>
            <p>Live prices, trades and unusual moves come from this project&apos;s own pipeline. The findings are from its 90-day study, 29 June to 27 September 2026. The wider market comes from <a href="https://www.coingecko.com" target="_blank" rel="noreferrer noopener">CoinGecko</a>.</p>
            <p>Market statistics, not investment advice.</p>
          </footer>
        </section>
      </main>
    </div>
  );
}
