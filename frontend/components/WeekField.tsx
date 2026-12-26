"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { DAYS, hh, hourOfWeek } from "@/lib/format";
import { calm, gsap } from "@/lib/motion";
import type { Week } from "@/lib/scene";
import { hourName, type Pattern, rhythm, usualHour, valueAt } from "@/lib/week";
import css from "./site.module.css";

const still = () => () => {};
/** The hour of the week in the visitor's browser; null in the server's HTML, which may be read in another hour. */
export const useHour = () => useSyncExternalStore(still, () => hourOfWeek(), () => null);

/** The week in 3D. It only draws while it is on screen. */
export function WeekField({ week: pattern }: { week: Pattern }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const now = useHour();
  const [picked, setPicked] = useState(-1);
  const pick = useRef(-1);
  const { peak } = rhythm(pattern);
  // Every third hour, with the peak in place of its neighbour.
  const hours = [0, 3, 6, 9, 12, 15, 18, 21].map((h) => (Math.abs(h - peak) < 2 ? peak : h));
  const most = Math.max(...pattern.hours.flat());

  useEffect(() => {
    if (now === null) return;
    const el = box.current!, cv = canvas.current!, stop = new AbortController();
    let week: Week | null = null, dead = false;
    const still = calm();
    let W = 0, H = 0, near = false, mx = 0, tx = 0, grow = still ? 1 : 0;
    const see = new IntersectionObserver(([e]) => { near = e.isIntersecting; }, { rootMargin: "10%" });
    see.observe(el);
    const put = (n: Element, p: { x: number; y: number } | null) => { (n as HTMLElement).style.transform = p ? `translate(${p.x}px, ${p.y}px)` : "translate(-999px, 0)"; };
    const point = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect(), k = week?.pick(e.clientX - r.left, e.clientY - r.top) ?? -1;
      tx = ((e.clientX - r.left) / r.width) * 2 - 1;
      if (k !== pick.current) { pick.current = k; setPicked(k); }
    };
    cv.addEventListener("pointermove", point, stop);
    cv.addEventListener("pointerdown", point, stop);
    cv.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "touch") return; // a tap keeps its answer on screen
      tx = 0; pick.current = -1; setPicked(-1);
    }, stop);
    const loop = () => {
      if (!near || !week) return;
      const r = el.getBoundingClientRect();
      if (r.width !== W || r.height !== H) { W = r.width; H = r.height; week.resize(W, H); }
      if (!still) grow = Math.max(grow, Math.min(1, (innerHeight * 0.95 - r.top) / (innerHeight * 0.75)));
      mx += (tx - mx) * 0.05;
      const p = week.draw(grow, now, pick.current, still ? 0 : mx);
      const [hourTags, dayTags, nowTag, tip] = labels.current!.children;
      p.hours.forEach((q, i) => put(hourTags.children[i], q));
      p.days.forEach((q, i) => put(dayTags.children[i], q));
      put(nowTag, pick.current === now ? null : p.now);
      put(tip, p.picked);
    };
    import("@/lib/scene").then(({ createWeek }) => {
      if (dead) return;
      try { week = createWeek(cv, pattern.hours, hours); } catch { el.dataset.flat = ""; }
    });
    gsap.ticker.add(loop);
    return () => { dead = true; stop.abort(); gsap.ticker.remove(loop); see.disconnect(); week?.dispose(); };
  }, [now, pattern]); // eslint-disable-line react-hooks/exhaustive-deps -- `hours` follows from `pattern`

  return (
    <>
      <p className={css.nowline}>{now !== null && <>Right now it&apos;s {hourName(now)}, {usualHour(pattern, now)}.</>}</p>
      <div ref={box} className={css.week}>
        <canvas ref={canvas} role="img" aria-label={`How much prices move in each hour of the week. The highest bars are around ${hh(peak)} UTC on weekdays.`} />
        <div ref={labels} className={css.labels} aria-hidden="true">
          <div>{hours.map((h) => <span key={h} data-peak={h === peak || undefined}>{hh(h)}</span>)}</div>
          <div>{DAYS.map((d) => <span key={d}>{d.slice(0, 3)}</span>)}</div>
          <em>Now</em>
          <strong>{picked >= 0 && <>{DAYS[Math.floor(picked / 24)]} {hh(picked % 24)}<b>{valueAt(pattern, picked).toFixed(2)}× average</b></>}</strong>
        </div>
      </div>
      {/* Only shown when the device has no 3D graphics. */}
      <div className={css.flat} aria-hidden="true">
        {pattern.hours.map((day, d) => (
          <div key={DAYS[d]}>
            <span>{DAYS[d].slice(0, 3)}</span>
            {day.map((v, h) => <i key={h} data-now={d * 24 + h === now || undefined} style={{ height: `${(v / most) * 100}%`, background: `color-mix(in oklab, #ff9a2e ${Math.max(0, Math.min(100, (v - 0.95) * 133))}%, #3f4855)` }} />)}
          </div>
        ))}
        <small><b>00:00</b><b>06:00</b><b>12:00</b><b>18:00</b><b>24:00</b></small>
      </div>
    </>
  );
}
