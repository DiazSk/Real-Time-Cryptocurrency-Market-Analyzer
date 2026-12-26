/** CoinGecko's answers, cut down to what the pages show. Server only: a full answer is up to 100 times larger. */
import "server-only";
import { colorOf } from "./coin-colors";
import { byId, COINS } from "./coins";
import { type CoinDetail, getCategories, getCoin, getGlobal, getTop, getTrending, orNull } from "./coingecko";

export type Face = { id: string; s: string; name: string; icon: string; color: string };
export type Listing = Face & { price: number; h1: number | null; h24: number | null; d7: number | null; cap: number; volume: number; week: number[] };
export type World = {
  /** Null when CoinGecko didn't answer; the rest of the section still shows. */
  totals: { cap: number; volume: number; btc: number; eth: number; coins: number; markets: number } | null;
  change: number;
  top: Listing[];
  trending: (Face & { price: number | null; h24: number | null })[];
  groups: { name: string; cap: number; change: number; icons: string[] }[];
};
export type Exchange = { name: string; pair: string; price: number; usd: number; url: string | null };
export type Facts = {
  face: Face;
  price: number;
  updated: string;
  changes: { h1: number | null; h24: number | null; d7: number | null; d30: number | null; y1: number | null };
  low: number | null; high: number | null; rank: number | null; cap: number; share: number | null; volume: number;
  ath: number | null; athDate: string | null; supply: number | null; max: number | null;
  week: number[]; exchanges: Exchange[]; rates: Record<string, number>;
  site: string | null; explorer: string | null; community: string | null; about: string;
};

const small = (url: string) => url.replace("/large/", "/small/");
const five = (n: number) => Number(n.toPrecision(5));
const every = (list: number[], step: number) => list.filter((_, i) => i % step === 0 || i === list.length - 1).map(five);

/** Our own name, logo and colour for the eight we follow, CoinGecko's for the rest. */
function face(id: string, symbol: string, name: string, icon: string): Face {
  const ours = byId(id);
  return ours ? { id, s: ours.s, name: ours.name, icon: ours.icon, color: ours.color } : { id, s: symbol.toUpperCase(), name, icon: small(icon), color: colorOf(id) };
}

export async function getWorld(): Promise<World | null> {
  const [markets, global, trending, groups] = await Promise.all([orNull(getTop()), orNull(getGlobal()), orNull(getTrending()), orNull(getCategories())]);
  if (!markets) return null;
  const now = markets.reduce((n, m) => n + (m.market_cap ?? 0), 0);
  const before = markets.reduce((n, m) => n + (m.market_cap ?? 0) - (m.market_cap_change_24h ?? 0), 0);
  const g = global?.data;
  return {
    totals: g ? { cap: g.total_market_cap.usd ?? now, volume: g.total_volume.usd ?? 0, btc: g.market_cap_percentage.btc, eth: g.market_cap_percentage.eth, coins: g.active_cryptocurrencies, markets: g.markets } : null,
    change: (now / before - 1) * 100, // CoinGecko's own total jumps when it adds or drops a coin, so this follows the same 100
    top: markets.filter((m) => m.current_price && m.market_cap).map((m) => ({
      ...face(m.id, m.symbol, m.name, m.image),
      price: m.current_price!, cap: m.market_cap!, volume: m.total_volume ?? 0,
      h1: m.price_change_percentage_1h_in_currency, h24: m.price_change_percentage_24h_in_currency, d7: m.price_change_percentage_7d_in_currency,
      week: every(m.sparkline_in_7d?.price ?? [], 4),
    })),
    trending: (trending?.coins ?? []).slice(0, 7).map(({ item: t }) => ({ ...face(t.id, t.symbol, t.name, t.small), price: t.data?.price ?? null, h24: t.data?.price_change_percentage_24h?.usd ?? null })),
    groups: (groups ?? []).slice(0, 7).map((c) => ({ name: c.name, cap: c.market_cap ?? 0, change: c.market_cap_change_24h ?? 0, icons: c.top_3_coins })),
  };
}

// On BNB and Dogecoin it reports more than CoinGecko counts on all exchanges together, so its other figures aren't used either.
const IMPOSSIBLE = new Set(["CoinUp.io"]);

/** The biggest markets by dollar volume, only where this coin is the one being bought and sold. */
export function rankExchanges(d: Pick<CoinDetail, "tickers" | "symbol" | "market_data">): Exchange[] {
  const total = d.market_data.total_volume.usd ?? Infinity;
  const best = new Map<string, Exchange>();
  for (const t of d.tickers) {
    const usd = t.converted_volume.usd, price = t.converted_last.usd, name = t.market.name;
    if (!usd || !price || usd > total || t.is_stale || t.is_anomaly || IMPOSSIBLE.has(name) || t.base.toUpperCase() !== d.symbol.toUpperCase()) continue;
    const target = t.target.length < 13 ? t.target : `${t.target.slice(0, 5)}…${t.target.slice(-4)}`; // some are contract addresses
    const key = `${name} ${target}`;
    if (usd > (best.get(key)?.usd ?? 0)) best.set(key, { name, pair: `${t.base.toUpperCase()}/${target}`, price, usd, url: t.trade_url });
  }
  return [...best.values()].sort((a, b) => b.usd - a.usd).slice(0, 10);
}

const FIAT = "usd eur gbp jpy inr cad aud chf cny krw brl mxn sgd hkd sek nok dkk pln czk huf try zar thb idr php myr vnd twd nzd aed sar ils pkr bdt ngn uah btc eth".split(" ");
/** CoinGecko's descriptions are HTML from outside. Only the words are kept, up to the end of a sentence. */
function words(html = "") {
  const text = html.replace(/<[^>]*>/g, "").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
  if (text.length <= 420) return text;
  const end = text.lastIndexOf(". ", 420);
  return end > 120 ? text.slice(0, end + 1) : `${text.slice(0, text.lastIndexOf(" ", 420))}…`;
}

export async function getFacts(id: string): Promise<Facts> {
  const [d, global] = await Promise.all([getCoin(id), orNull(getGlobal())]);
  const m = d.market_data, cap = m.market_cap.usd ?? 0, world = global?.data.total_market_cap.usd;
  return {
    face: face(d.id, d.symbol, d.name, d.image.small),
    price: m.current_price.usd ?? 0,
    updated: d.last_updated,
    changes: {
      h1: m.price_change_percentage_1h_in_currency?.usd ?? null, h24: m.price_change_percentage_24h_in_currency?.usd ?? null, d7: m.price_change_percentage_7d_in_currency?.usd ?? null,
      d30: m.price_change_percentage_30d_in_currency?.usd ?? null, y1: m.price_change_percentage_1y_in_currency?.usd ?? null,
    },
    low: m.low_24h.usd, high: m.high_24h.usd, rank: d.market_cap_rank, cap, share: world ? (cap / world) * 100 : null, volume: m.total_volume.usd ?? 0,
    ath: m.ath.usd, athDate: m.ath_date.usd, supply: m.circulating_supply, max: m.max_supply,
    week: every(m.sparkline_7d?.price ?? [], 1),
    exchanges: rankExchanges(d),
    rates: Object.fromEntries(FIAT.flatMap((c) => (m.current_price[c] ? [[c, m.current_price[c]]] : []))),
    site: d.links.homepage.find(Boolean) ?? null, explorer: d.links.blockchain_site.find(Boolean) ?? null, community: d.links.subreddit_url || null,
    about: byId(id)?.about ?? words(d.description.en),
  };
}

/** The coin after this one: around our eight, or down the list by market value. */
export async function getNext(id: string): Promise<Face> {
  const at = COINS.findIndex((c) => c.id === id);
  if (at >= 0) return COINS[(at + 1) % COINS.length];
  const top = await orNull(getTop());
  const m = top?.[(top.findIndex((x) => x.id === id) + 1) % top.length];
  return m ? face(m.id, m.symbol, m.name, m.image) : COINS[0];
}
