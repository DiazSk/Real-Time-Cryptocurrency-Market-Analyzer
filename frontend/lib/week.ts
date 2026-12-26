/** How much prices move in each hour of the week, and what that says about any one hour. */
import type { Week as Pattern } from "./api";
import { DAYS, hh } from "./format";

export type { Pattern };

/** From the API when dbt has built it, otherwise the 90-day study in analysis/, read back from its heatmap. */
export const STUDY: Pattern = {
  from: "2026-06-29T00:00:00Z",
  to: "2026-09-27T00:00:00Z",
  hours: [
  [1.38, 1.32, 1.13, 0.98, 0.86, 0.93, 0.92, 0.9, 1.02, 0.97, 0.85, 0.96, 1.24, 1.53, 1.7, 1.47, 1.22, 1.21, 1.08, 0.93, 0.93, 0.93, 0.94, 0.8],
  [1.08, 1.07, 0.99, 0.91, 0.86, 0.87, 0.81, 0.87, 0.88, 0.8, 0.81, 0.83, 1.06, 1.55, 1.51, 1.36, 1.13, 1.13, 1.26, 1.04, 0.95, 0.95, 0.88, 0.8],
  [0.94, 1.07, 0.97, 0.89, 0.9, 0.83, 0.82, 0.82, 0.97, 0.83, 0.79, 0.86, 1.15, 1.42, 1.63, 1.71, 1.2, 1.09, 1.22, 1.06, 1.11, 1.17, 1.07, 0.88],
  [0.94, 1.16, 0.9, 0.92, 0.75, 0.87, 0.76, 0.86, 1.13, 1.02, 0.98, 0.9, 1.21, 1.4, 1.55, 1.47, 1.36, 1.08, 1.07, 0.95, 0.82, 0.76, 0.87, 0.81],
  [1.03, 1.2, 1.07, 0.92, 0.84, 0.88, 0.85, 0.91, 0.98, 1.11, 0.95, 1.05, 1.56, 1.67, 1.84, 1.43, 1.26, 1.04, 1.06, 0.99, 0.97, 0.9, 0.89, 0.73],
  [0.87, 0.88, 0.82, 0.8, 0.86, 1.84, 0.83, 0.73, 0.82, 0.8, 0.78, 0.66, 0.73, 0.82, 0.81, 0.93, 0.86, 0.93, 0.89, 0.69, 0.76, 0.83, 0.73, 0.71],
  [0.83, 0.84, 0.9, 0.75, 0.77, 0.81, 0.69, 0.71, 0.69, 0.75, 0.62, 0.68, 0.77, 0.78, 1.15, 0.88, 0.9, 0.94, 0.75, 0.62, 0.68, 1.06, 1.25, 1.12],
],
};

export const valueAt = (w: Pattern, k: number) => w.hours[Math.floor(k / 24)][k % 24];

/** The liveliest and quietest hour of the day, over all seven days. */
export function rhythm(w: Pattern) {
  const mean = Array.from({ length: 24 }, (_, h) => w.hours.reduce((n, day) => n + day[h], 0) / 7);
  const peak = mean.indexOf(Math.max(...mean)), low = mean.indexOf(Math.min(...mean));
  return { peak, low, ratio: mean[peak] / mean[low] };
}

export function usualHour(w: Pattern, k: number) {
  const v = valueAt(w, k);
  return `${v < 0.92 ? "usually a quiet hour" : v > 1.2 ? "usually a lively hour" : "usually an average hour"}: prices moved ${v.toFixed(2)}× their average`;
}
export const hourName = (k: number) => `${DAYS[Math.floor(k / 24)]}, ${hh(k % 24)} UTC`;
