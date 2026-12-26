/** Our own API (src/api). Every answer is checked, so a changed field fails here and not somewhere in a chart. */
import { z } from "zod";
import type { Bar, Trade } from "./bars";

const PORT = 8000;
/** In the browser the API is on the same machine as the page, so a phone on the same network works too. */
const base = () =>
  typeof window === "undefined"
    ? (process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? `http://localhost:${PORT}`)
    : (process.env.NEXT_PUBLIC_API_URL ?? `http://${location.hostname}:${PORT}`);
export const socketUrl = () => `${process.env.NEXT_PUBLIC_WS_URL ?? base().replace(/^http/, "ws")}/ws/prices/ALL`;

async function get<T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${base()}/api/v1${path}`, { cache: "no-store", signal });
  if (!res.ok) throw Object.assign(new Error(`${res.status} on ${path}`), { status: res.status });
  return schema.parse(await res.json());
}

/** For the server: a page shouldn't wait for an API that isn't there. */
export const orNothing = <T>(ask: (signal: AbortSignal) => Promise<T>): Promise<T | null> => ask(AbortSignal.timeout(1500)).catch(() => null);

const maybe = z.number().nullable();
const coinNow = z.object({
  price: z.number(),
  high_24h: z.number(),
  low_24h: z.number(),
  vwap_24h: z.number(),
  volume_24h: z.number(),
  quote_volume_24h: z.number(),
  trades_24h: z.number(),
  minutes_24h: z.number(),
  last_minute_trades: z.number(),
  usual_minute_trades: maybe,
  swing_ratio: maybe,
  last_hour: z.array(z.number()).nullable(),
  price_1h_ago: maybe,
  price_24h_ago: maybe,
});
const overviewSchema = z.object({ since: z.string(), as_of: z.string(), coins: z.record(z.string(), coinNow) });
export type Overview = z.infer<typeof overviewSchema>;

const weekSchema = z.object({ from: z.string(), to: z.string(), hours: z.array(z.array(z.number()).length(24)).length(7) });
export type Week = z.infer<typeof weekSchema>;

const tradeSchema = z
  .object({ id: z.number(), time: z.number(), price: z.number(), size: z.number(), taker_side: z.enum(["buy", "sell"]) })
  .transform((t): Trade => ({ id: t.id, at: t.time * 1000, price: t.price, usd: t.price * t.size, buy: t.taker_side === "buy" }));

const candleSchema = z
  .object({
    window_start: z.string(),
    open_price: z.coerce.number(),
    high_price: z.coerce.number(),
    low_price: z.coerce.number(),
    close_price: z.coerce.number(),
    quote_volume: z.coerce.number(),
    trade_count: z.number(),
  })
  .transform((c): Bar => ({
    t: Date.parse(c.window_start) / 1000,
    open: c.open_price,
    high: c.high_price,
    low: c.low_price,
    close: c.close_price,
    usd: c.quote_volume,
    trades: c.trade_count,
    final: true,
  }));

/** An unusual minute, as the pipeline's detector recorded it. `times` is how many times its usual size the move was. */
export type Move = { t: number; pct: number; times: number; from: number; to: number; severity: string };
const alertSchema = z
  .object({ severity: z.string(), z_score: z.number(), price_change_pct: z.number(), old_price: z.number(), new_price: z.number(), window_start: z.string() })
  .transform((a): Move => ({ t: Date.parse(a.window_start) / 1000, pct: a.price_change_pct, times: Math.abs(a.z_score), from: a.old_price, to: a.new_price, severity: a.severity }));

/** What the WebSocket sends that we use; everything else (hello, keepalive, pong) is ignored. */
export const frameSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("trade"), symbol: z.string() }).loose(),
  z.object({
    type: z.enum(["price_update", "initial_data"]),
    symbol: z.string(),
    data: z.object({ windowStart: z.number(), open: z.number(), high: z.number(), low: z.number(), close: z.number(), quoteVolume: z.number(), tradeCount: z.number() }),
  }),
]);
export { tradeSchema };

const LABEL: Record<number, string> = { 1: "1m", 5: "5m", 15: "15m", 60: "1h" };

export const api = {
  overview: (signal?: AbortSignal) => get("/overview", overviewSchema, signal),
  week: (signal?: AbortSignal) => get("/patterns/week", weekSchema, signal),
  /** Oldest first. A coin with no candles in the range is an empty list, not an error. */
  async candles(s: string, minutes: number, n: number): Promise<Bar[]> {
    const since = new Date(Date.now() - Math.max(n * minutes * 1.3, 1440) * 60_000).toISOString();
    try {
      return (await get(`/historical/${s}?interval=${LABEL[minutes]}&limit=${n}&start_time=${since}`, z.array(candleSchema))).reverse();
    } catch (e) {
      if ((e as { status?: number }).status === 404) return [];
      throw e;
    }
  },
  trades: async (s: string, seconds: number) => (await get(`/trades/${s}?seconds=${seconds}`, z.object({ trades: z.array(tradeSchema) }))).trades,
  /** Newest first. */
  moves: async (s: string) => (await get(`/alerts/${s}?hours=24&limit=100`, z.object({ alerts: z.array(alertSchema) }))).alerts,
};
