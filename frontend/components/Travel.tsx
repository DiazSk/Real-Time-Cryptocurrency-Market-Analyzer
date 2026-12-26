"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ComponentProps, createContext, useContext, useEffect, useRef, useState, useTransition } from "react";
import { calm, gsap, startScrolling } from "@/lib/motion";
import css from "./site.module.css";

type Look = { icon: string; color: string };
const Go = createContext<(href: string, look: Look, keepScroll: boolean) => void>(() => {});

/** Where the market page was left, so coming back from a coin lands on the same spot. */
export const place = { s: "BTC", y: 0, page: 0 };

let moved = false;
/** True once the visitor has gone from one page to another here, false on the page they arrived at. */
export const hasTravelled = () => moved;

/** The sweep of a coin's colour between pages. It stays up until the next page is ready, so there is never a half-drawn one. */
export function Travel({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [loading, startLoading] = useTransition();
  const [look, setLook] = useState<Look | null>(null);
  const veil = useRef<HTMLDivElement>(null);
  const step = useRef<"rest" | "covering" | "covered">("rest");

  useEffect(startScrolling, []);
  // The sweep follows the page by hand: Safari tints its toolbar with the colour of a fixed layer, and keeps it.
  useEffect(() => {
    const follow = () => { if (step.current !== "rest") veil.current!.style.top = `${scrollY}px`; };
    addEventListener("scroll", follow);
    return () => removeEventListener("scroll", follow);
  }, []);

  const go = (href: string, next: Look, keepScroll: boolean) => {
    if (step.current !== "rest") return;
    moved = true;
    const leave = () => startLoading(() => router.push(href, { scroll: !keepScroll }));
    if (calm()) return leave();
    step.current = "covering";
    setLook(next);
    const el = veil.current!;
    gsap.timeline({ onComplete: () => { step.current = "covered"; leave(); } })
      .fromTo(el, { clipPath: "inset(100% 0 0 0)", display: "grid", top: scrollY }, { clipPath: "inset(0% 0 0 0)", duration: 0.6, ease: "expo.inOut" })
      .fromTo(el.firstElementChild, { scale: 0.6, rotate: -40 }, { scale: 1, rotate: 0, duration: 0.6, ease: "expo.out" }, 0.25);
  };

  useEffect(() => {
    if (loading || step.current !== "covered") return;
    gsap.timeline({ onComplete: () => { step.current = "rest"; } })
      .to(veil.current, { clipPath: "inset(0 0 100% 0)", duration: 0.65, ease: "expo.inOut", delay: 0.05 })
      .set(veil.current, { display: "none" });
  }, [loading]);

  return (
    <Go value={go}>
      {children}
      <div ref={veil} className={css.veil} style={{ background: look?.color }} aria-hidden="true">
        <span>{look && <Image unoptimized src={look.icon} alt="" width={120} height={120} />}</span>
      </div>
    </Go>
  );
}

/** A normal link, with the sweep in front of it. `keepScroll` is for pages that find their own place again. */
export function TravelLink({ look, keepScroll = false, onClick, href, ...rest }: Omit<ComponentProps<typeof Link>, "href"> & { href: string; look: Look; keepScroll?: boolean }) {
  const go = useContext(Go);
  return (
    <Link
      {...rest}
      href={href}
      prefetch={false} // a coin page asks CoinGecko, which limits how often we may
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        go(href, look, keepScroll);
      }}
    />
  );
}

export const CoinLink = ({ coin, ...rest }: { coin: Look & { id: string } } & Omit<ComponentProps<typeof TravelLink>, "href" | "look">) => (
  <TravelLink {...rest} href={`/coins/${coin.id}`} look={coin} />
);
