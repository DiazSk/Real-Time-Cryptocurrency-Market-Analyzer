/** Small pieces several pages use. */
import Image from "next/image";
import { asOf, health } from "@/lib/feed";
import { clock } from "@/lib/format";
import css from "./site.module.css";

/** The live feed's state, in words. On a phone it only shows when something is wrong. */
export function Pulse({ children }: { children?: React.ReactNode }) {
  const state = health();
  if (state === "live" && !children) return null;
  return (
    <p className={css.pulse} data-state={state} role={state === "live" ? undefined : "status"}>
      <i />
      {state === "down" ? "The live feed is down. Trying again." : state === "late" ? `No new minute since ${clock(Date.parse(asOf()), false)}` : state === "connecting" ? "Connecting" : children}
    </p>
  );
}

export const tone = (n: number | null) => (n && n > 0 ? css.up : n && n < 0 ? css.down : "");

export function Logo({ src, size = 24 }: { src: string; size?: number }) {
  return <Image unoptimized src={src} alt="" width={size} height={size} className={css.logo} />;
}

/** Where a value sits against "usual", which is always the middle. Each step to the side doubles or halves it. */
export function Dial({ value, low, high }: { value: number; low: string; high: string }) {
  const at = 50 + Math.max(-1, Math.min(1, Math.log2(value || 0.01) / 2)) * 50;
  return (
    <div className={css.dial} aria-hidden="true">
      <div><i style={{ left: `${at}%` }} /></div>
      <span>{low}</span><span>Usual</span><span>{high}</span>
    </div>
  );
}

/** A small line chart without axes. */
export function Spark({ values, change }: { values: number[]; change: number | null }) {
  if (values.length < 2) return <span />;
  const lo = Math.min(...values), hi = Math.max(...values);
  const d = values.map((v, i) => `${i ? "L" : "M"}${((i / (values.length - 1)) * 120).toFixed(1)} ${(30 - ((v - lo) / (hi - lo || 1)) * 28).toFixed(1)}`).join("");
  return <svg viewBox="0 0 120 32" preserveAspectRatio="none" className={`${css.spark} ${tone(change)}`} aria-hidden="true"><path d={d} /></svg>;
}
