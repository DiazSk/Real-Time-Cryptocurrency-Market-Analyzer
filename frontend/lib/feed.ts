/**
 * The live market, shared by every page. The API's overview gives each coin's day in one small answer;
 * the WebSocket carries every trade and every finished candle on from there.
 */
import { useSyncExternalStore } from "react";
import { api, frameSchema, type Move, type Overview, socketUrl, tradeSchema } from "./api";
import { addFinal, addTrade, type Bar, group, mergeTrades, type Trade } from "./bars";
import { COINS } from "./coins";

export type Status = "connecting" | "live" | "down";
type Book = { bars: Bar[]; longer: Record<number, Bar[]>; trades: Trade[]; moves: Move[]; loaded: boolean };

const KEEP_MS = 5 * 60_000;
const KEEP_TRADES = 4000;
const book: Record<string, Book> = Object.fromEntries(COINS.map((c) => [c.s, { bars: [], longer: {}, trades: [], moves: [], loaded: false }]));
let day: Overview | null = null;
let status: Status = "connecting";
let watched = "BTC";

/* ---- what the pages read ---- */

export const trades = (s: string) => book[s].trades;
export const moves = (s: string) => book[s].moves;
export const isLoaded = (s: string) => book[s].loaded;
export const today = (s: string) => day?.coins[s] ?? null;
export const asOf = () => day?.as_of ?? "";
/** How many hours the "24-hour" figures really cover: fewer until the pipeline has run for a day. */
export const minutesCovered = () => (day ? Math.min(24 * 60, Math.round((Date.parse(day.as_of) - Date.parse(day.since)) / 60_000)) : 24 * 60);
export const hoursCovered = () => Math.max(1, Math.round(minutesCovered() / 60));
/** False while the longer candles are on their way, so a chart can wait instead of showing half of them. */
export const hasLonger = (s: string, minutes: number) => minutes === 1 || !!book[s].longer[minutes];
export const grouped = (s: string, minutes: number, n: number) => group(book[s].bars, book[s].longer[minutes] ?? [], minutes, n);
export const lastBar = (s: string): Bar | undefined => book[s].bars.at(-1);
/** The newest trade's price, or the last finished minute's until one arrives. 0 before anything is known. */
export const priceOf = (s: string) => book[s].trades[0]?.price ?? today(s)?.price ?? 0;

const since = (s: string, then: number | null | undefined) => (then && priceOf(s) ? (priceOf(s) / then - 1) * 100 : null);
/** Percent change, or null when the pipeline hasn't run that long. */
export const hourChange = (s: string) => since(s, today(s)?.price_1h_ago);
export const dayChange = (s: string) => since(s, today(s)?.price_24h_ago);
export const dayRange = (s: string) => {
  const d = today(s);
  return d && { low: Math.min(d.low_24h, priceOf(s)), high: Math.max(d.high_24h, priceOf(s)) };
};

/** How the coin compares with its own recent past: 1 is typical. Null until there is an hour to compare with. */
export function reading(s: string) {
  const d = today(s);
  if (!d?.usual_minute_trades || !d.swing_ratio || minutesCovered() < 60) return null;
  return {
    trades: d.last_minute_trades,
    usual: d.usual_minute_trades,
    busy: d.last_minute_trades / d.usual_minute_trades,
    jumpy: d.swing_ratio,
    average: d.vwap_24h,
    gap: (priceOf(s) / d.vwap_24h - 1) * 100,
  };
}

/** The live feed's health. "late" means it is connected but no finished minute has arrived for a while. */
export function health(): Status | "late" {
  if (status !== "live" || !day) return status;
  return Date.now() - Date.parse(day.as_of) > 4 * 60_000 ? "late" : "live";
}

/* ---- keeping it current ---- */

let version = 0;
let dirty = false;
const watchers = new Set<() => void>();
const touch = () => { dirty = true; };

/** The server's answer, so the first screen has numbers before anything is fetched here. */
export function seed(first: Overview | null) {
  if (typeof window === "undefined") day = first; // the server outlives a request, so an old answer must not linger
  else if (first && (!day || first.as_of > day.as_of)) day = first;
}

async function refresh() {
  try {
    day = await api.overview();
    book[watched].moves = await api.moves(watched);
    touch();
  } catch { /* the next minute tries again; the page shows how old its figures are */ }
}

async function load(s: string) {
  const b = book[s];
  const [bars, recent, found] = await Promise.all([api.candles(s, 1, 180), api.trades(s, 180), api.moves(s)]);
  b.trades = mergeTrades(b.trades, recent);
  for (const t of [...b.trades].reverse()) if (!bars.length || t.at >= (bars.at(-1)!.t + (bars.at(-1)!.final ? 60 : 0)) * 1000) addTrade(bars, t);
  Object.assign(b, { bars, moves: found, loaded: true });
  touch();
}

/** Loads a coin's candles, trades and moves the first time a page shows it. The feed keeps them current. */
export function watch(s: string) {
  watched = s;
  if (!book[s].loaded) load(s).catch(() => setTimeout(() => watched === s && !book[s].loaded && watch(s), 5000));
}
export function watchLonger(s: string, minutes: number) {
  if (minutes === 1 || book[s].longer[minutes]) return;
  api.candles(s, minutes, 100).then((bars) => { book[s].longer[minutes] = bars; touch(); }, () => setTimeout(() => watched === s && watchLonger(s, minutes), 5000));
}

function hear(raw: string) {
  const frame = frameSchema.safeParse(JSON.parse(raw)).data;
  const b = frame && book[frame.symbol];
  if (!b) return;
  if (frame.type === "trade") {
    const t = tradeSchema.safeParse(frame).data;
    if (!t || t.id <= (b.trades[0]?.id ?? 0)) return;
    b.trades.unshift(t);
    if (b.trades.length > KEEP_TRADES || b.trades.at(-1)!.at < t.at - 2 * KEEP_MS) b.trades = b.trades.slice(0, KEEP_TRADES).filter((x) => x.at > t.at - KEEP_MS);
    if (b.loaded) addTrade(b.bars, t);
  } else {
    const c = frame.data;
    if (b.loaded) addFinal(b.bars, { t: c.windowStart, open: c.open, high: c.high, low: c.low, close: c.close, usd: c.quoteVolume, trades: c.tradeCount, final: true });
    if (frame.type === "price_update") soon();
  }
  touch();
}

/** All eight candles of a minute arrive within a moment of each other; one refresh covers them. */
let waiting: ReturnType<typeof setTimeout> | undefined;
function soon() {
  waiting ??= setTimeout(() => { waiting = undefined; refresh(); }, 2000 + Math.random() * 2000);
}

let started = false;
function start() {
  if (started) return;
  started = true;
  let tries = 0, heard = 0;
  const connect = () => {
    const ws = new WebSocket(socketUrl());
    const ping = setInterval(() => (Date.now() - heard > 60_000 ? ws.close() : ws.readyState === 1 && ws.send('{"type":"ping"}')), 25_000);
    heard = Date.now();
    ws.onopen = () => {
      status = "live";
      if (tries) { // trades were missed meanwhile, so everything is asked for again
        const sizes = Object.keys(book[watched].longer).map(Number);
        for (const b of Object.values(book)) Object.assign(b, { loaded: false, longer: {} });
        sizes.forEach((m) => watchLonger(watched, m));
      }
      tries = 0;
      watch(watched);
      refresh();
    };
    ws.onmessage = (e) => { heard = Date.now(); hear(e.data); };
    ws.onclose = () => {
      clearInterval(ping);
      status = "down";
      touch();
      setTimeout(connect, Math.min(30_000, 1000 * 2 ** tries++));
    };
  };
  connect();
  // Numbers on screen refresh four times a second at most: faster can't be read.
  setInterval(() => { if (dirty) { dirty = false; version++; watchers.forEach((w) => w()); } }, 250);
  setInterval(() => { if (!day || Date.now() - Date.parse(day.as_of) > 150_000) refresh(); touch(); }, 60_000);
}

const subscribe = (fn: () => void) => {
  watchers.add(fn);
  start();
  return () => { watchers.delete(fn); };
};
/** Redraws the component when the market moves. Read the values with the functions above. */
export const useMarket = () => useSyncExternalStore(subscribe, () => version, () => 0);
