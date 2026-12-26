/** Numbers and times as words on the page. Null means "not known yet" and shows as a dash. */
const digits = (n: number) => (n >= 1000 ? 2 : n >= 1 ? 3 : n >= 0.01 ? 5 : n >= 0.0001 ? 7 : n >= 0.000001 ? 8 : 10);
/** `like` fixes the number of decimals, so prices of one coin line up. */
export const price = (n: number, like = n) => n.toLocaleString("en-US", { minimumFractionDigits: digits(like), maximumFractionDigits: digits(like) });
export const usd = (n: number, like = n) => `$${price(n, like)}`;
export const dollars = (n: number) => n < 0.01 ? "< $0.01" : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const short = (n: number) => "$" + (n >= 1e12 ? (n / 1e12).toFixed(2) + "T" : n >= 1e9 ? (n / 1e9).toFixed(2) + "B" : n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "K" : n.toFixed(0));
export const big = (n: number) => (n >= 1e12 ? `$${(n / 1e12).toFixed(2)} trillion` : `$${(n / 1e9).toFixed(0)} billion`);
export const count = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });
export const units = (n: number) => (n >= 1e12 ? `${(n / 1e12).toFixed(2)} trillion` : n >= 1e9 ? `${(n / 1e9).toFixed(2)} billion` : n >= 1e6 ? `${(n / 1e6).toFixed(2)} million` : count(n));
export const times = (n: number) => `${n.toFixed(1)}×`;
export function percent(n: number | null) {
  if (n === null) return "–";
  const places = Math.abs(n) >= 100 ? 0 : 2, x = Number(n.toFixed(places)) || 0;
  return `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(places)}%`;
}

export const clock = (ms: number, seconds = true) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", ...(seconds && { second: "2-digit" }) });
export const date = (ms: number, year = false) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC", ...(year && { year: "numeric" }) });
/** In the visitor's own time zone, to stand beside `clock`. Browser only: the server doesn't know the zone. */
export const localDate = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
/** "The last hour", "the last 6 hours". */
export const lastHours = (n: number) => (n === 1 ? "last hour" : `last ${n} hours`);
export const ago = (ms: number) => {
  const m = Math.max(1, Math.round((Date.now() - ms) / 60_000));
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};
export const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };

export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;
/** 0 is Monday 00:00 UTC, 167 is Sunday 23:00. */
export const hourOfWeek = (at = new Date()) => ((at.getUTCDay() + 6) % 7) * 24 + at.getUTCHours();

export const busyWord = (n: number) => (n > 1.6 ? "much busier than usual" : n > 1.15 ? "a little busier than usual" : n < 0.6 ? "very quiet" : n < 0.85 ? "a little quieter than usual" : "as busy as usual");
export const jumpyWord = (n: number) => (n > 1.25 ? "moving more than usual" : n < 0.8 ? "calmer than usual" : "moving about as much as usual");
