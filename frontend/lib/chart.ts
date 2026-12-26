/** The flat chart. It draws candles exactly where the 3D ones come to rest. */
import type { Move } from "./api";
import type { Bar } from "./bars";
import { clock, price } from "./format";

export type ChartView = { lo: number; hi: number; key: string };

/** How far the candles still have to slide left, and the newest candle as it is shown right now. */
export type Glide = { key: string; slide: number; bar: Bar | null; at: number; from: number; since: number };
export const glideFrom = (): Glide => ({ key: "", slide: 0, bar: null, at: 0, from: 0, since: 0 });
/** Trades arrive in steps and minutes end at once. This eases both, so candles grow and slide instead of jumping. */
export function glide(g: Glide, list: Bar[], key: string): Bar[] {
  const at = performance.now(), dt = at - g.at, last = list[list.length - 1];
  g.at = at;
  if (g.key !== key || !g.bar || dt > 2000) { g.key = key; g.from = 0; g.bar = { ...last }; } // another coin, or the tab was away
  else if (last.t !== g.bar.t) {
    const t = g.bar.t;
    g.from = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : g.slide + list.filter((b) => b.t > t).length; g.since = at;
    g.bar = { ...last, high: last.open, low: last.open, close: last.open, usd: 0 };
  }
  const k = 1 - Math.exp(-dt / 160), b = g.bar;
  const q = Math.min(1, (at - g.since) / 1100);
  g.slide = g.from * (1 - q * q * (3 - 2 * q));
  for (const f of ["open", "high", "low", "close", "usd"] as const) b[f] += (last[f] - b[f]) * k;
  b.trades = last.trades;
  return [...list.slice(0, -1), b];
}
type Live = { hover: { x: number; y: number } | null; moves: Move[] };

const UP = "#21c98b", DOWN = "#ff4d57", INK = "#f1f2f3", DIM = "#8b9099", LINE = "rgba(255,255,255,.055)";
let font = ""; // the page's own typeface, read once it has loaded

/** Where candles go inside the canvas: room for prices on the right, volume and times below. */
export const plotOf = (w: number, h: number) => ({ x: 0, y: 10, w: w - (w < 500 ? 68 : 74), h: h - 24 - Math.round(h * 0.15) - 10 });

/** Fits the price scale to what is shown: widens quickly so nothing is cut off, narrows slowly so the chart doesn't lurch. */
export function settle(view: ChartView, lo: number, hi: number, key: string) {
  const pad = (hi - lo) * 0.1 || hi * 0.0005, a = lo - pad, b = hi + pad, fresh = view.key !== key;
  view.key = key;
  view.lo += (a - view.lo) * (fresh ? 1 : a < view.lo ? 0.07 : 0.025);
  view.hi += (b - view.hi) * (fresh ? 1 : b > view.hi ? 0.07 : 0.025);
}

/** A pipeline that has only just started has few candles. This keeps them at a normal width; the empty ones aren't drawn. */
export function pad(list: Bar[], n: number, minutes: number): Bar[] {
  const { t, open } = list[0];
  return [...Array.from({ length: Math.max(0, n - list.length) }, (_, i) => ({ t: t - (n - list.length - i) * minutes * 60, open, high: open, low: open, close: open, usd: 0, trades: 0 })), ...list];
}

/** Clears the canvas, draws round prices and returns the tools both charts use. */
function board(canvas: HTMLCanvasElement, w: number, h: number, view: ChartView, pw: number, y0: number, ph: number, like: number) {
  const dpr = Math.min(2, devicePixelRatio);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const g = canvas.getContext("2d")!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  font ||= `500 11.5px ${getComputedStyle(document.body).fontFamily}`;
  g.font = font;
  g.textBaseline = "middle";
  const y = (p: number) => y0 + ph - ((p - view.lo) / (view.hi - view.lo)) * ph;
  const raw = (view.hi - view.lo) / 5, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const unit = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => k >= raw)!;
  for (let p = Math.ceil(view.lo / unit) * unit; p < view.hi; p += unit) {
    g.fillStyle = LINE; g.fillRect(0, Math.round(y(p)), pw, 1);
    if (Math.abs(y(p) - y(like)) > 16) { g.fillStyle = DIM; g.fillText(unit >= 1 ? p.toLocaleString("en-US", { maximumFractionDigits: 1 }) : price(p, like), pw + 10, y(p)); }
  }
  const pill = (p: number, color: string, ink: string) => {
    const label = price(p, like), tw = Math.max(w - pw - 6, g.measureText(label).width + 14);
    g.fillStyle = color; g.beginPath(); g.roundRect(w - tw, y(p) - 10, tw, 20, 4); g.fill();
    g.fillStyle = ink; g.fillText(label, w - tw + 7, y(p) + 0.5);
  };
  const cross = (cx: number, cy: number) => {
    g.strokeStyle = "rgba(255,255,255,.28)"; g.setLineDash([3, 3]);
    g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, h - 24); g.moveTo(0, cy); g.lineTo(pw, cy); g.stroke(); g.setLineDash([]);
  };
  return { g, y, pill, cross };
}

/** A line through time. `steps` holds each price until the next trade, which is what really happened. */
export function drawLine(canvas: HTMLCanvasElement, w: number, h: number, points: { t: number; v: number }[], [from, to]: number[], view: ChartView, hover: Live["hover"], full: (t: number) => string, brief: (t: number) => string, steps: boolean, tint?: string) {
  const pw = plotOf(w, h).w, y0 = 34, ph = h - 24 - y0 - 12, now = points[points.length - 1];
  const { g, y, pill, cross } = board(canvas, w, h, view, pw, y0, ph, now.v);
  const x = (t: number) => ((t - from) / (to - from)) * (pw - 8);
  const days = (to - from) / 86_400_000;
  const marks = Math.max(2, Math.min(Math.round(pw / 170), days > 1 ? Math.floor(days) : 99)); // never the same date twice
  g.textAlign = "center"; g.fillStyle = DIM;
  for (let i = 0; i < marks; i++) { const t = from + ((i + 0.5) / marks) * (to - from); g.fillText(brief(t), x(t), h - 9); }
  g.textAlign = "left";
  const color = tint ?? (now.v >= points[0].v ? UP : DOWN);
  g.beginPath();
  points.forEach((p, i) => { if (!i) g.moveTo(Math.max(0, x(p.t)), y(p.v)); else { if (steps) g.lineTo(x(p.t), y(points[i - 1].v)); g.lineTo(x(p.t), y(p.v)); } });
  if (steps) g.lineTo(x(to), y(now.v));
  g.strokeStyle = color; g.lineWidth = 2; g.lineJoin = "round"; g.stroke(); g.lineWidth = 1;
  g.lineTo(x(to), h - 24); g.lineTo(0, h - 24); g.closePath();
  const wash = g.createLinearGradient(0, y0, 0, h - 24);
  wash.addColorStop(0, color + "38"); wash.addColorStop(1, color + "00");
  g.fillStyle = wash; g.fill();
  g.fillStyle = color; g.beginPath(); g.arc(x(to), y(now.v), 4.5, 0, 7); g.fill();
  pill(now.v, color, "#08090b");
  if (hover && hover.x < pw && hover.y < h - 24) {
    const t = from + (hover.x / (pw - 8)) * (to - from);
    let i = points.findIndex((p) => p.t > t);
    i = i < 0 ? points.length - 1 : Math.max(0, i - 1);
    const p = points[i], px = Math.max(0, x(steps ? t : p.t));
    cross(px, y(p.v));
    g.fillStyle = INK; g.beginPath(); g.arc(px, y(p.v), 4, 0, 7); g.fill();
    pill(p.v, INK, "#08090b");
    g.fillText(full(p.t), 10, 16.5);
  }
}

export function drawChart(canvas: HTMLCanvasElement, w: number, h: number, bars: Bar[], view: ChartView, live: Live, minutes: number, slide: number) {
  const { x: x0, y: y0, w: pw, h: ph } = plotOf(w, h);
  const step = pw / bars.length, bw = step * 0.66;
  const now = bars[bars.length - 1];
  const { g, y, pill, cross } = board(canvas, w, h, view, pw, y0, ph, now.close);
  const every = Math.max(1, Math.round(90 / step));
  g.textAlign = "center";
  const mid = (i: number) => x0 + (i + 0.5 + slide) * step;
  g.save(); g.beginPath(); g.rect(0, 0, pw, h); g.clip(); // a new candle slides in from behind the prices
  bars.forEach((b, i) => { if (b.trades && Math.round(b.t / 60 / minutes) % every === 0) { g.fillStyle = DIM; g.fillText(clock(b.t * 1000, false), mid(i), h - 9); } });
  g.textAlign = "left";

  const vol = Math.round(h * 0.15) - 8, most = Math.max(1, ...bars.map((b) => b.usd));
  bars.forEach((b, i) => {
    if (!b.trades) return;
    const cx = mid(i), up = b.close >= b.open;
    g.fillStyle = up ? UP : DOWN;
    g.globalAlpha = 0.28;
    const v = (b.usd / most) * vol;
    g.fillRect(cx - bw / 2, h - 24 - v, bw, v);
    g.globalAlpha = 1;
    g.fillRect(cx - 0.65, y(b.high), 1.3, Math.max(1, y(b.low) - y(b.high)));
    const top = y(Math.max(b.open, b.close)), tall = Math.max(1.5, y(Math.min(b.open, b.close)) - top);
    g.beginPath(); g.roundRect(cx - bw / 2, top, bw, tall, Math.min(1.5, tall / 2)); g.fill();
  });

  const rule = (p: number, color: string, dash: number[]) => {
    if (p < view.lo || p > view.hi) return;
    g.strokeStyle = color; g.lineWidth = 1; g.setLineDash(dash);
    g.beginPath(); g.moveTo(0, Math.round(y(p)) + 0.5); g.lineTo(pw, Math.round(y(p)) + 0.5); g.stroke(); g.setLineDash([]);
  };
  // What people paid on average since the left edge of the chart, weighted by money traded.
  let paid = 0, money = 0;
  g.strokeStyle = "#e9c46a"; g.lineWidth = 1.5; g.beginPath();
  let started = false;
  bars.forEach((b, i) => {
    if (!b.trades) return;
    paid += ((b.high + b.low + b.close) / 3) * b.usd; money += b.usd;
    const px = mid(i), py = Math.min(y0 + ph, Math.max(y0, y(paid / money)));
    if (started) g.lineTo(px, py); else g.moveTo(px, py);
    started = true;
  });
  g.stroke(); g.lineWidth = 1;
  for (const m of live.moves) {
    const i = bars.findIndex((b, k) => m.t >= b.t && (k === bars.length - 1 || m.t < bars[k + 1].t));
    if (i < 0) continue;
    const up = m.pct > 0, px = mid(i), py = up ? y(bars[i].high) - 13 : y(bars[i].low) + 13;
    g.fillStyle = INK; g.beginPath(); g.arc(px, py, 7.5, 0, 7); g.fill();
    g.strokeStyle = "#08090b"; g.lineWidth = 1.6; g.beginPath();
    const s = up ? -1 : 1;
    g.moveTo(px - 3, py - s * 1.2); g.lineTo(px, py + s * 2.2); g.lineTo(px + 3, py - s * 1.2); g.stroke(); g.lineWidth = 1;
  }
  g.restore();
  g.textAlign = "left"; // restore() brought the centred times back
  const color = now.close >= now.open ? UP : DOWN;
  rule(now.close, color, [1, 3]);
  pill(now.close, color, "#08090b");

  if (live.hover && live.hover.x < pw && live.hover.y < h - 24) {
    const i = Math.min(bars.length - 1, Math.max(0, Math.floor(live.hover.x / step - slide))), b = bars[i], cx = mid(i);
    cross(cx, live.hover.y);
    const p = view.lo + (1 - (live.hover.y - y0) / ph) * (view.hi - view.lo);
    if (live.hover.y < y0 + ph) pill(p, "#f1f2f3", "#08090b");
    if (!b.trades) return; // padding, before the pipeline started
    const parts: [string, string][] = [["", clock(b.t * 1000, false)], ["Open ", price(b.open, now.close)], ["High ", price(b.high, now.close)], ["Low ", price(b.low, now.close)], [minutes === 1 && b === now ? "Now " : "Close ", price(b.close, now.close)], ["Trades ", b.trades.toLocaleString("en-US")]];
    let x = 10;
    const wide = parts.reduce((n, q) => n + g.measureText(q.join("")).width + 14, 8);
    g.fillStyle = "rgba(8,9,11,.82)"; g.fillRect(4, 4, Math.min(wide, pw), 24);
    for (const [k, val] of w < 500 ? [parts[0], parts[4]] : parts) {
      g.fillStyle = DIM; g.fillText(k, x, 16.5); x += g.measureText(k).width;
      g.fillStyle = k && k !== "Trades " ? (b.close >= b.open ? UP : DOWN) : INK; g.fillText(val, x, 16.5); x += g.measureText(val).width + 14;
    }
  }
}
