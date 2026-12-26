/**
 * Server-side CoinGecko REST proxy.
 *
 * All functions here MUST only be called from Server Components, Server Actions,
 * or Route Handlers. The `server-only` import below is a build-time guard:
 * if this module is ever pulled into a Client Component, the build fails
 * immediately rather than silently exposing process.env to the browser bundle.
 *
 * Caching is delegated to Next.js ISR (`fetch(url, { next: { revalidate } })`).
 * The browser never asks CoinGecko for data (coin icons
 * do load from its image host); the Next.js server caches and serves stale-while-revalidate.
 */
import "server-only";
import { notFound } from "next/navigation";
import { cache } from "react";

const BASE_URL = process.env.COINGECKO_BASE_URL ?? "https://api.coingecko.com/api/v3";
const API_KEY = process.env.COINGECKO_API_KEY ?? "";

type FetchOpts = {
  /** Seconds. Passed to Next.js `fetch` `{ next: { revalidate } }`. */
  revalidate: number;
  /** Query params. Falsy values are skipped. */
  params?: Record<string, string | number | boolean | undefined>;
};

/** The last good answer per URL, so a rate limit shows slightly old figures instead of none. */
const lastGood = new Map<string, unknown>();
const REMEMBERED = 60;

async function cgFetch<T>(path: string, opts: FetchOpts): Promise<T> {
  const url = new URL(`${BASE_URL}${path}`);
  if (opts.params) {
    for (const [k, v] of Object.entries(opts.params)) {
      if (v === undefined || v === null || v === "") continue;
      url.searchParams.set(k, String(v));
    }
  }

  const headers: HeadersInit = { Accept: "application/json" };
  if (API_KEY) {
    // Demo / free tier auth header. Pro tier would use x-cg-pro-api-key.
    headers["x-cg-demo-api-key"] = API_KEY;
  }

  const key = url.toString();
  try {
    const data = await request<T>(key, path, headers, opts.revalidate);
    lastGood.delete(key);
    lastGood.set(key, data);
    if (lastGood.size > REMEMBERED) lastGood.delete(lastGood.keys().next().value!);
    return data;
  } catch (error) {
    if (!lastGood.has(key)) throw error;
    console.warn(`${error}; serving the last good answer for ${path}`);
    return lastGood.get(key) as T;
  }
}

/** For sections that can say "not available" and leave the rest of the page alone. */
export function orNull<T>(answer: Promise<T>): Promise<T | null> {
  return answer.catch((error) => {
    console.error(String(error));
    return null;
  });
}

async function request<T>(url: string, path: string, headers: HeadersInit, revalidate: number): Promise<T> {
  const res = await fetch(url, { headers, next: { revalidate }, signal: AbortSignal.timeout(6000) });

  if (res.status === 429) {
    const retryAfter = Number(res.headers.get("Retry-After") ?? 60);
    const err = new Error(`CoinGecko rate limit hit. Retry after ${retryAfter}s.`);
    err.name = "RateLimitError";
    // Next.js strips messages from server errors in production but keeps a digest that is already set.
    throw Object.assign(err, { digest: `rate-limit;${retryAfter}` });
  }

  if (res.status === 404) notFound();
  if (!res.ok) {
    throw new Error(`CoinGecko ${path} failed: HTTP ${res.status} ${res.statusText}`);
  }

  return (await res.json()) as T;
}

type Usd = { usd: number | null };

export type MarketCoin = {
  id: string; symbol: string; name: string; image: string; current_price: number | null; market_cap: number | null; market_cap_rank: number | null;
  total_volume: number | null; market_cap_change_24h: number | null; price_change_percentage_1h_in_currency: number | null;
  price_change_percentage_24h_in_currency: number | null; price_change_percentage_7d_in_currency: number | null; sparkline_in_7d: { price: number[] } | null;
};
export type GlobalStats = { data: { active_cryptocurrencies: number; markets: number; total_market_cap: Usd; total_volume: Usd; market_cap_percentage: Record<string, number> } };
export type Trending = { coins: { item: { id: string; name: string; symbol: string; small: string; data?: { price?: number; price_change_percentage_24h?: Usd } } }[] };
export type Category = { name: string; market_cap: number | null; market_cap_change_24h: number | null; top_3_coins: string[] };
export type Ticker = {
  market: { name: string }; base: string; target: string; converted_last: Usd; converted_volume: Usd; is_anomaly: boolean; is_stale: boolean; trade_url: string | null;
};
export type CoinDetail = {
  id: string; name: string; symbol: string; image: { small: string }; market_cap_rank: number | null; description: { en?: string };
  links: { homepage: string[]; blockchain_site: string[]; subreddit_url: string | null }; tickers: Ticker[]; last_updated: string;
  market_data: {
    current_price: Record<string, number>; market_cap: Usd; total_volume: Usd; high_24h: Usd; low_24h: Usd; ath: Usd; ath_date: { usd: string | null };
    circulating_supply: number | null; max_supply: number | null; sparkline_7d?: { price: number[] };
    price_change_percentage_1h_in_currency: Usd; price_change_percentage_24h_in_currency: Usd; price_change_percentage_7d_in_currency: Usd;
    price_change_percentage_30d_in_currency: Usd; price_change_percentage_1y_in_currency: Usd;
  };
};

export const getTop = () =>
  cgFetch<MarketCoin[]>("/coins/markets", { revalidate: 120, params: { vs_currency: "usd", order: "market_cap_desc", per_page: 100, sparkline: true, price_change_percentage: "1h,24h,7d" } });
// cache(): a page and its metadata both need these, and fetch doesn't share a request that has a signal.
export const getGlobal = cache(() => cgFetch<GlobalStats>("/global", { revalidate: 120 }));
export const getTrending = () => cgFetch<Trending>("/search/trending", { revalidate: 300 });
export const getCategories = () => cgFetch<Category[]>("/coins/categories", { revalidate: 600, params: { order: "market_cap_desc" } });
export const getCoin = cache((id: string) =>
  cgFetch<CoinDetail>(`/coins/${encodeURIComponent(id)}`, { revalidate: 120, params: { localization: false, tickers: true, community_data: false, developer_data: false, sparkline: true } }));
/** One price a day for a year: [epoch ms, price]. */
export const getYear = (id: string) =>
  cgFetch<{ prices: [number, number][] }>(`/coins/${encodeURIComponent(id)}/market_chart`, { revalidate: 3600, params: { vs_currency: "usd", days: 365, interval: "daily" } });
