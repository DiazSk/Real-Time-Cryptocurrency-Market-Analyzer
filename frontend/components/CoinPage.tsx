"use client";

/** Everything about one coin: what our pipeline measures live, then the wider facts from CoinGecko. */
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Overview } from "@/lib/api";
import type { Coin } from "@/lib/coins";
import * as feed from "@/lib/feed";
import { ago, busyWord, clock, count, date, host, jumpyWord, lastHours, percent, price, short, times, units, usd } from "@/lib/format";
import { calm, growBars, gsap } from "@/lib/motion";
import type { CoinModel } from "@/lib/scene";
import type { Exchange, Face, Facts } from "@/lib/world";
import { Dial, Logo, Pulse, tone } from "./bits";
import { PriceBoard } from "./PriceBoard";
import css from "./site.module.css";
import { CoinLink, hasTravelled, place, TravelLink } from "./Travel";

const rise = (i: number) => ({ "--i": i }) as React.CSSProperties;
const GECKO = <a href="https://www.coingecko.com" target="_blank" rel="noreferrer noopener">CoinGecko</a>;

function Convert({ s, now, rates }: { s: string; now: number; rates: Record<string, number> }) {
  const [text, setText] = useState("1");
  const [to, setTo] = useState("usd");
  const value = (parseFloat(text) || 0) * now * (rates[to] / rates.usd);
  return (
    <section className={css.convert} aria-label={`Convert ${s}`}>
      <label><input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value.replace(/[^\d.]/g, "").slice(0, 12))} aria-label={`Amount of ${s}`} /><span>{s}</span></label>
      <div>
        <output aria-live="off">{value.toLocaleString("en-US", { maximumFractionDigits: value >= 1 ? 2 : 8, minimumFractionDigits: 2 })}</output>
        <select value={to} onChange={(e) => setTo(e.target.value)} aria-label="Currency">{Object.keys(rates).map((c) => <option key={c} value={c}>{c.toUpperCase()}</option>)}</select>
      </div>
    </section>
  );
}

type ShellProps = { coin: Face; next: Face; now: number; line: string; spans: [string, number | null][]; links: [string, string][]; note: ReactNode; live?: boolean; chart: ReactNode; figures: ReactNode; children: ReactNode };

/** The frame every coin page shares. The first screen holds the price, its changes, the chart and the key figures. */
function Shell({ coin, next, now, line, spans, links, note, live, chart, figures, children }: ShellProps) {
  const root = useRef<HTMLDivElement>(null);
  const hero = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (hasTravelled()) title.current!.focus({ preventScroll: true });
    const still = calm(), box = canvas.current!.parentElement!, stop = new AbortController();
    let model: CoinModel | null = null, dead = false, W = 0, H = 0, mx = 0, my = 0, tx = 0, ty = 0;
    const pose = { spin: still ? -0.5 : -5.2 };
    const ctx = gsap.context(growBars, root);
    import("@/lib/scene").then(({ createCoin }) => {
      if (dead) return;
      try { model = createCoin(canvas.current!, coin.s, coin.color); } catch { return; } // the flat logo stays
      delete box.dataset.flat;
      if (!still) ctx.add(() => { gsap.to(pose, { spin: -0.5, duration: 2.4, ease: "expo.out" }); });
    });
    addEventListener("pointermove", (e) => { tx = (e.clientX / innerWidth) * 2 - 1; ty = (e.clientY / innerHeight) * 2 - 1; }, stop);
    const loop = (t: number) => {
      if (!hero.current) return; // leaving
      const top = hero.current.getBoundingClientRect().top;
      root.current!.toggleAttribute("data-past", top < -120);
      const r = box.getBoundingClientRect();
      if (!model || r.bottom < 0) return;
      if (r.width !== W || r.height !== H) { W = r.width; H = r.height; model.resize(W, H); }
      mx += (tx - mx) * 0.05; my += (ty - my) * 0.05;
      const gone = Math.max(0, -top / innerHeight);
      if (still) model.draw(pose.spin, 0.12);
      else model.draw(pose.spin + Math.sin(t * 0.55) * 0.22 + mx * 0.4 + gone * 3.2, 0.12 + my * 0.18 + Math.sin(t * 0.4) * 0.04);
    };
    gsap.ticker.add(loop);
    return () => { dead = true; stop.abort(); gsap.ticker.remove(loop); ctx.revert(); model?.dispose(); };
  }, [coin.s, coin.color]);

  return (
    <div ref={root} className={css.page} style={{ "--coin": coin.color } as React.CSSProperties}>
      <header className={css.nav} data-solid>
        <TravelLink href="/" look={coin} keepScroll className={css.back}><span aria-hidden="true">←</span> The market</TravelLink>
        <p className={css.who}><Logo src={coin.icon} size={22} /><b>{coin.name}</b>{now ? usd(now) : ""}</p>
        <nav aria-label="Sections">{links.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}</nav>
        {live && <Pulse />}
      </header>
      <main>
        <section ref={hero} className={css.face}>
          <div className={css.intro}>
            <div className={css.model} data-flat=""><canvas ref={canvas} aria-hidden="true" /><Logo src={coin.icon} size={108} /></div>
            <div className={css.title}>
              <h1 ref={title} tabIndex={-1} className={css.rise} data-long={coin.name.length > 13 || undefined}>{coin.name}{coin.s !== coin.name && <> <small>{coin.s}</small></>}</h1>
              <strong className={css.rise} style={rise(1)}>{now ? usd(now) : "–"}</strong>
            </div>
            <p className={css.rise} style={rise(2)}>{line}</p>
          </div>
          <dl className={`${css.spans} ${css.rise}`} style={rise(3)}>
            {spans.map(([label, n]) => <div key={label}><dt>{label}</dt><dd className={tone(n)}>{percent(n)}</dd></div>)}
          </dl>
          {chart}
          <aside className={css.figures} aria-label="Key figures">{figures}</aside>
        </section>
        {children}
        <CoinLink coin={next} className={css.next} style={{ "--next": next.color } as React.CSSProperties}>
          <span>Next coin</span><b>{next.name}</b><Logo src={next.icon} size={72} />
        </CoinLink>
      </main>
      <footer className={css.foot}>
        <p>{note}</p>
        <p>Market statistics, not investment advice.</p>
      </footer>
    </div>
  );
}

/** What people look up first: where the price sits in its day, what the coin is worth, how much trades, how it compares with its peak. */
function Figures({ now, low, high, avg, hours = 24, f }: { now: number; low?: number | null; high?: number | null; avg?: number; hours?: number; f: Facts | null }) {
  const at = (p: number) => `${Math.max(0, Math.min(1, (p - low!) / (high! - low! || 1))) * 100}%`;
  const below = f?.ath ? Math.round((1 - now / f.ath) * 100) : 0;
  return (
    <>
      {low && high && (
        <div className={css.reach}>
          <h2>{hours}-hour range</h2>
          <div className={css.track}><i data-grow />{avg && <em data-at="avg" style={{ left: at(avg) }} />}<em data-at="now" style={{ left: at(now) }} /></div>
          <p><span>{usd(low, now)}</span><span>{((high / low - 1) * 100).toFixed(2)}% apart</span><span>{usd(high, now)}</span></p>
        </div>
      )}
      <dl>
        {avg && <div><dt data-key="avg">Average price, {lastHours(hours)}</dt><dd>{usd(avg, now)}</dd></div>}
        {f && (
          <>
            <div><dt>Market value</dt><dd>{f.cap ? short(f.cap) : "Unknown"}<small>{[f.rank && `Rank ${f.rank}`, f.cap && f.share && `${f.share.toFixed(f.share > 1 ? 1 : 2)}% of all crypto`].filter(Boolean).join(", ")}</small></dd></div>
            <div><dt>Traded in 24 hours</dt><dd>{short(f.volume)}<small>All exchanges</small></dd></div>
            {f.ath && <div><dt>Highest price ever</dt><dd>{usd(f.ath)}<small>{f.athDate && date(Date.parse(f.athDate), true)}{below > 0 && `, now ${below}% lower`}</small></dd></div>}
            {f.supply && <div><dt>In circulation</dt><dd>{units(f.supply)}<small>{f.max ? `${Math.min(100, (f.supply / f.max) * 100).toFixed(0)}% of the ${units(f.max)} limit` : "No fixed limit"}</small></dd></div>}
          </>
        )}
      </dl>
      {!f && <p className={css.wait}>Market value, supply, exchanges and longer changes come from CoinGecko, which isn&apos;t answering right now.</p>}
    </>
  );
}

function Places({ name, now, list }: { name: string; now: number; list: Exchange[] }) {
  return (
    <section id="exchanges" className={css.places}>
      <h2>Where {name} trades</h2>
      <p>{list.length === 10 ? "The ten biggest markets" : "The biggest markets"} by value traded in 24 hours, as each exchange reports it. Exchanges with impossible figures are left out.</p>
      <ol>
        {list.map((x) => (
          <li key={x.name + x.pair}>
            <b>{x.url ? <a href={x.url} target="_blank" rel="noreferrer noopener">{x.name}</a> : x.name}</b><span>{x.pair}</span>
            <div><i data-grow style={{ width: `${(x.usd / list[0].usd) * 100}%` }} /></div>
            <strong>{short(x.usd)}</strong><span>{usd(x.price, now)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function About({ name, text, f }: { name: string; text: string; f: Facts | null }) {
  const links = ([["Website", f?.site], ["Explorer", f?.explorer], ["Community", f?.community]] as const).filter(([, url]) => url?.startsWith("http"));
  return (
    <section id="facts" className={css.about}>
      <div>
        <h2>About {name}</h2>
        <p data-quiet={text ? undefined : ""}>{text || `CoinGecko has no description of ${name}.`}</p>
      </div>
      <dl>{links.map(([label, url]) => <div key={label}><dt>{label}</dt><dd><a href={url!} target="_blank" rel="noreferrer noopener">{host(url!)}</a></dd></div>)}</dl>
    </section>
  );
}

/** A coin our pipeline doesn't follow: CoinGecko's figures only, and it says so. */
export function WideCoin({ facts: f, next }: { facts: Facts; next: Face }) {
  const { name, s } = f.face, c = f.changes, places = f.exchanges.length > 2;
  return (
    <Shell coin={f.face} next={next} now={f.price} links={places ? [["exchanges", "Exchanges"], ["facts", "About"]] : [["facts", "About"]]}
      line={`CoinGecko's price, updated every few minutes. Our pipeline doesn't follow ${name} trade by trade.`}
      spans={[["1 hour", c.h1], ["24 hours", c.h24], ["7 days", c.d7], ["30 days", c.d30], ["1 year", c.y1]]}
      note={<>All figures on this page come from {GECKO}.</>}
      chart={<PriceBoard id={f.face.id} week={f.week} updated={f.updated} now={f.price} />}
      figures={<><Figures now={f.price} low={f.low} high={f.high} f={f} />{f.rates.usd && <Convert s={s} now={f.price} rates={f.rates} />}</>}>
      {places && <Places name={name} now={f.price} list={f.exchanges} />}
      <About name={name} text={f.about} f={f} />
    </Shell>
  );
}

/** One of our eight: everything the pipeline measures, then the wider facts, which may be missing. */
export function OurCoin({ coin, facts: f, next, first }: { coin: Coin; facts: Facts | null; next: Face; first: Overview | null }) {
  feed.seed(first);
  feed.useMarket();
  const { s, name } = coin;
  useEffect(() => { place.s = s; feed.watch(s); }, [s]);

  const now = feed.priceOf(s) || f?.price || 0, d = feed.today(s), range = feed.dayRange(s), r = feed.reading(s), moves = feed.moves(s), hours = feed.hoursCovered();
  const day = feed.dayChange(s), minutes = feed.grouped(s, 1, 10).reverse(), latest = moves[0];
  const line = r ? `${name} is ${busyWord(r.busy)}, and ${jumpyWord(r.jumpy)}.` : feed.health() === "down" && !d ? (now ? "The live feed isn't answering, so this is CoinGecko's price." : "Neither the live feed nor CoinGecko is answering right now.") : `Learning what's usual for ${name}. This takes about an hour of trades.`;
  return (
    <Shell live coin={coin} next={next} now={now} links={[["today", "Today"], ["moves", "Unusual moves"], ...(f ? [["exchanges", "Exchanges"] as [string, string]] : []), ["facts", "About"]]}
      line={line}
      spans={[["1 hour", feed.hourChange(s) ?? f?.changes.h1 ?? null], ["24 hours", day ?? f?.changes.h24 ?? null], ["7 days", f?.changes.d7 ?? null], ["30 days", f?.changes.d30 ?? null], ["1 year", f?.changes.y1 ?? null]]}
      note={<>Live prices, trades and unusual moves come from this project&apos;s own pipeline. Longer changes, exchanges and facts come from {GECKO}.</>}
      chart={<PriceBoard id={coin.id} s={s} week={f?.week ?? []} updated={f?.updated} now={now} />}
      figures={
        <>
          <Figures now={now} low={range?.low ?? f?.low} high={range?.high ?? f?.high} avg={d?.vwap_24h} hours={range ? hours : 24} f={f} />
          {feed.isLoaded(s) && (
            <a href="#moves" className={css.latest}>
              <b>{moves.length ? `${moves.length} unusual ${moves.length === 1 ? "move" : "moves"} in the ${lastHours(hours)}` : `No unusual moves in the ${lastHours(hours)}`}</b>
              {latest && <span>Last one <i className={tone(latest.pct)}>{percent(latest.pct)}</i>, {ago(latest.t * 1000)}</span>}
            </a>
          )}
          {now > 0 && <Convert s={s} now={now} rates={f?.rates.usd ? f.rates : { usd: 1 }} />}
        </>
      }>
      <section id="today" className={css.day}>
        <h2>The {lastHours(hours)}</h2>
        {d ? (
          <>
            <dl className={css.sums}>
              <div><dt>Traded on Coinbase</dt><dd>{short(d.quote_volume_24h)}</dd></div>
              <div><dt>{s} traded</dt><dd>{units(d.volume_24h)}</dd></div>
              <div><dt>Trades</dt><dd>{count(d.trades_24h)}</dd></div>
              <div><dt>Change in 24 hours</dt><dd className={tone(day)}>{d.price_24h_ago ? `${now < d.price_24h_ago ? "−" : "+"}${usd(Math.abs(now - d.price_24h_ago), now)}` : "–"}</dd></div>
              <div><dt>Minutes with trades</dt><dd>{count(d.minutes_24h)} of {count(feed.minutesCovered())}</dd></div>
            </dl>
            {r && (
              <div className={css.pair}>
                <div><p><b>{count(r.trades)} trades</b> in the last full minute. Over the past hour it averaged {count(r.usual)}.</p><Dial value={r.busy} low="Quiet" high="Busy" /></div>
                <div><p>The last hour&apos;s price swings are <b>{times(r.jumpy)}</b> the size of its normal swings today.</p><Dial value={r.jumpy} low="Calm" high="Restless" /></div>
              </div>
            )}
          </>
        ) : <p>The pipeline hasn&apos;t finished a minute of {name} trades yet.</p>}
      </section>

      <div className={css.halves}>
        <section id="moves">
          <h2>Unusual moves</h2>
          <p>Minutes when the price moved more than 4 times its usual size over the hour before.</p>
          {moves.length ? (
            <ul className={css.alerts}>
              {moves.slice(0, 6).map((m) => (
                <li key={m.t}>
                  <b className={tone(m.pct)}>{m.pct > 0 ? "Jumped" : "Dropped"} {percent(m.pct)}</b><time>{ago(m.t * 1000)}</time>
                  <span>{usd(m.from, now)} to {usd(m.to, now)}</span><span>{m.severity[0] + m.severity.slice(1).toLowerCase()}, {times(m.times)} usual</span>
                </li>
              ))}
            </ul>
          ) : feed.isLoaded(s) && <p>None in the {lastHours(hours)}.</p>}
        </section>
        <section>
          <h2>Minute by minute</h2>
          <p>The latest one-minute candles, as the pipeline writes them.</p>
          <table>
            <thead><tr>{["Time", "Open", "High", "Low", "Close", "Value", "Trades"].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>
              {minutes.map((b, i) => (
                <tr key={b.t}><td>{i || b.final ? clock(b.t * 1000, false) : "Now"}</td><td>{price(b.open, now)}</td><td>{price(b.high, now)}</td><td>{price(b.low, now)}</td><td className={tone(b.close - b.open)}>{price(b.close, now)}</td><td>{short(b.usd)}</td><td>{count(b.trades)}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      {f && <Places name={name} now={now} list={f.exchanges} />}
      <About name={name} text={coin.about} f={f} />
    </Shell>
  );
}
