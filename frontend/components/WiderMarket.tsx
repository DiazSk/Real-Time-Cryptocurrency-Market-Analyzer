"use client";

/** The market beyond our eight coins, from CoinGecko: a map by market value, what people search for, groups, and every coin. */
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { byId } from "@/lib/coins";
import { dayChange, hourChange, priceOf } from "@/lib/feed";
import { big, count, percent, price, short } from "@/lib/format";
import { type Tile, treemap } from "@/lib/treemap";
import type { Listing, World } from "@/lib/world";
import { Spark, tone } from "./bits";
import css from "./site.module.css";
import { CoinLink, place } from "./Travel";

const PER_PAGE = 25;
const leave = () => { place.y = scrollY; };

/** The coins we follow show our live price; the rest show CoinGecko's. The first draw has to match the server's, so it isn't live yet. */
function quote<T extends { id: string; price: number | null; h24: number | null; h1?: number | null }>(c: T, live: boolean) {
  const s = byId(c.id)?.s;
  if (!live || !s || !priceOf(s)) return { ...c, ours: !!s };
  return { ...c, ours: true, price: priceOf(s), h1: hourChange(s) ?? c.h1, h24: dayChange(s) ?? c.h24 };
}

const shade = (n: number) => `color-mix(in oklab, ${n > 0 ? "#14a06c" : "#d93f49"} ${Math.min(78, Math.abs(n) * 15 + (Math.abs(n) < 0.05 ? 0 : 8))}%, #20242b)`;

function MarketMap({ top, live }: { top: Listing[]; live: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [tiles, setTiles] = useState<Tile[]>([]);
  useEffect(() => {
    const see = new ResizeObserver(([e]) => {
      const { width: w, height: h } = e.contentRect;
      setTiles(treemap(top.slice(0, w < 700 ? 16 : 34).map((c) => c.cap), w, h));
    });
    see.observe(box.current!);
    return () => see.disconnect();
  }, [top]);
  return (
    <div ref={box} className={css.map}>
      {tiles.map((t) => {
        const c = quote(top[t.i], live), font = Math.max(10, Math.min(76, t.w / 4.4, t.h / 2.9));
        return (
          <CoinLink key={c.id} coin={c} onClick={leave} aria-label={`${c.name}, ${big(c.cap)}, ${percent(c.h24)} in 24 hours`} title={`${c.name}: ${short(c.cap)}, ${percent(c.h24)}`}
            style={{ left: t.x, top: t.y, width: t.w - 3, height: t.h - 3, background: shade(c.h24 ?? 0), fontSize: font }}>
            {t.w > 38 && t.h > 24 && <b style={{ fontSize: Math.min(font, (t.w - 10) / (c.s.length * 0.72)) }}>{c.s}</b>}
            {t.w > 54 && t.h > 44 && <span style={{ fontSize: Math.max(11, Math.min(24, font * 0.5)) }}>{percent(c.h24)}</span>}
            {t.w > 200 && t.h > 150 && <small>{big(c.cap)}</small>}
          </CoinLink>
        );
      })}
    </div>
  );
}

const Icon = ({ src, size }: { src: string; size: number }) => <Image unoptimized src={src} alt="" width={size} height={size} />;

export function WiderMarket({ world }: { world: World | null }) {
  // Only our eight move here, so it redraws every three seconds instead of on every trade.
  const [beats, beat] = useState(0), live = beats > 0;
  useEffect(() => {
    const next = () => beat((n) => n + 1), soon = setTimeout(next, 100), t = setInterval(next, 3000);
    return () => { clearTimeout(soon); clearInterval(t); };
  }, []);
  const [page, setPage] = useState(() => place.page);
  const list = useRef<HTMLDivElement>(null);
  const turn = (n: number) => { setPage(n); place.page = n; list.current!.scrollIntoView({ block: "start" }); };

  if (!world) return (
    <section id="wider" className={css.wider}>
      <h2>The wider market isn&apos;t available right now</h2>
      <p>These figures come from CoinGecko, which isn&apos;t answering at the moment. The eight coins above come from our own pipeline and carry on. Reload in a minute to try again.</p>
    </section>
  );
  const { totals, top } = world, pages = Math.ceil(top.length / PER_PAGE);
  return (
    <section id="wider" className={css.wider}>
      <h2>{totals ? `The whole market is worth ${big(totals.cap)}` : "The 100 biggest coins"}</h2>
      <p>The 100 biggest coins together {world.change < 0 ? "lost" : "gained"} {Math.abs(world.change).toFixed(1)}% in 24 hours. These figures come from CoinGecko; our own pipeline follows only the eight coins above.</p>
      {totals && (
        <dl className={css.sums}>
          <div><dt>Traded in 24 hours</dt><dd>{short(totals.volume)}</dd></div>
          <div><dt>Bitcoin&apos;s share</dt><dd>{totals.btc.toFixed(1)}%</dd></div>
          <div><dt>Ethereum&apos;s share</dt><dd>{totals.eth.toFixed(1)}%</dd></div>
          <div><dt>Coins</dt><dd>{count(totals.coins)}</dd></div>
          <div><dt>Markets</dt><dd>{count(totals.markets)}</dd></div>
        </dl>
      )}
      <MarketMap top={top} live={live} />
      <p className={css.key}><span>Bigger tile, higher market value</span><span>{[-5, -1.5, 0, 1.5, 5].map((n) => <i key={n} style={{ background: shade(n) }} />)}Fell to rose, last 24 hours</span></p>

      <div className={css.duo}>
        {world.trending.length > 0 && (
          <section>
            <h3>Most searched today</h3>
            <ol>
              {world.trending.map((t) => {
                const c = quote(t, live);
                return <li key={c.id}><CoinLink coin={c} onClick={leave}><Icon src={c.icon} size={30} /><b>{c.name}<small>{c.s}</small></b><strong>{c.price === null ? "–" : `$${price(c.price)}`}</strong><i className={tone(c.h24)}>{percent(c.h24)}</i></CoinLink></li>;
              })}
            </ol>
          </section>
        )}
        {world.groups.length > 0 && (
          <section>
            <h3>Biggest groups</h3>
            <ol>
              {world.groups.map((c) => (
                <li key={c.name}><div><span>{c.icons.map((u) => <Icon key={u} src={u} size={26} />)}</span><b>{c.name}</b><strong>{short(c.cap)}</strong><i className={tone(c.change)}>{percent(c.change)}</i></div></li>
              ))}
            </ol>
            <p>One coin can be in several groups.</p>
          </section>
        )}
      </div>

      <div ref={list} className={css.every}>
        <h3>The 100 biggest coins</h3>
        <table>
          <thead><tr>{["Rank", "Coin", "Price", "1 hour", "24 hours", "7 days", "Market value", "Traded in 24 hours", "Last 7 days"].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>
            {top.slice(page * PER_PAGE, (page + 1) * PER_PAGE).map((row, i) => {
              const c = quote(row, live);
              return (
                <tr key={c.id}>
                  <td>{page * PER_PAGE + i + 1}</td>
                  <td><CoinLink coin={c} onClick={leave}><Icon src={c.icon} size={26} /><b>{c.name}</b><small>{c.s}</small>{c.ours && <em>Live</em>}</CoinLink></td>
                  <td>${price(c.price)}</td><td className={tone(c.h1)}>{percent(c.h1)}</td><td className={tone(c.h24)}>{percent(c.h24)}</td><td className={tone(c.d7)}>{percent(c.d7)}</td>
                  <td>{short(c.cap)}</td><td>{short(c.volume)}</td>
                  <td><Spark values={c.week} change={c.d7} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <nav aria-label="Pages of coins">
          <button disabled={!page} onClick={() => turn(page - 1)}>Previous {PER_PAGE}</button>
          <span>Page {page + 1} of {pages}</span>
          <button disabled={page >= pages - 1} onClick={() => turn(page + 1)}>Next {PER_PAGE}</button>
        </nav>
      </div>
    </section>
  );
}
