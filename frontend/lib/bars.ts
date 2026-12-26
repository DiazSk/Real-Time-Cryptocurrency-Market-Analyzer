/** Candles from trades. Pure functions, tested in bars.test.mjs. */
export type Bar = {
  /** Start, in epoch seconds. */
  t: number;
  open: number;
  high: number;
  low: number;
  close: number;
  usd: number;
  trades: number;
  /** Written by the pipeline. Without it, the bar is still being built here from live trades. */
  final?: boolean;
};
/** `buy` says who started the trade, `at` is when it happened on the exchange, in epoch milliseconds. */
export type Trade = { id: number; price: number; usd: number; buy: boolean; at: number };

/** Adds a live trade to the minute it belongs to. Late ones are left to the pipeline's own candle. */
export function addTrade(bars: Bar[], { price, usd, at }: Trade) {
  const t = Math.floor(at / 60_000) * 60;
  const last = bars.at(-1);
  if (last && (t < last.t || (t === last.t && last.final))) return;
  if (!last || t > last.t) {
    bars.push({ t, open: price, high: price, low: price, close: price, usd, trades: 1 });
    return;
  }
  last.high = Math.max(last.high, price);
  last.low = Math.min(last.low, price);
  last.close = price;
  last.usd += usd;
  last.trades++;
}

/** Puts the pipeline's finished candle in place of the one built here. */
export function addFinal(bars: Bar[], bar: Bar) {
  let i = bars.length;
  while (i && bars[i - 1].t > bar.t) i--;
  if (i && bars[i - 1].t === bar.t) bars[i - 1] = bar;
  else bars.splice(i, 0, bar);
}

/**
 * The last `n` bars of `size` minutes. `older` holds longer bars from the database; only the ones that had
 * certainly finished are used, and everything after them is grouped from the minutes.
 */
export function group(minutes: Bar[], older: Bar[], size: number, n: number): Bar[] {
  if (size === 1) return minutes.slice(-n);
  const known = minutes.findLast((b) => b.final);
  const out = known ? older.filter((b) => b.t + size * 60 <= known.t + 60) : [...older];
  const from = out.length ? out.at(-1)!.t + size * 60 : 0;
  let head: Bar | undefined;
  for (const b of minutes) {
    if (b.t < from) continue;
    const t = Math.floor(b.t / (size * 60)) * size * 60;
    if (head?.t !== t) out.push((head = { ...b, t, final: false }));
    else {
      head.high = Math.max(head.high, b.high);
      head.low = Math.min(head.low, b.low);
      head.close = b.close;
      head.usd += b.usd;
      head.trades += b.trades;
    }
  }
  return out.slice(-n);
}

/** Newest first, each trade once. Both lists may hold the same trades: one from the database, one from the live feed. */
export function mergeTrades(a: Trade[], b: Trade[]): Trade[] {
  const seen = new Map([...a, ...b].map((t) => [t.id, t]));
  return [...seen.values()].sort((x, y) => y.id - x.id);
}
