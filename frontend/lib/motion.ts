/** One clock for the whole site: GSAP's ticker drives Lenis, and Lenis drives ScrollTrigger. */
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";

gsap.registerPlugin(ScrollTrigger);
export { gsap, ScrollTrigger };
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

let lenis: Lenis | null = null;

export function startScrolling() {
  gsap.ticker.lagSmoothing(0);
  lenis = calm() ? null : new Lenis({ lerp: 0.11 });
  lenis?.on("scroll", ScrollTrigger.update);
  const tick = (t: number) => lenis?.raf(t * 1000);
  gsap.ticker.add(tick);
  // Sections that arrive late (CoinGecko's) move everything below them.
  let again: ReturnType<typeof setTimeout>;
  const grown = new ResizeObserver(() => { clearTimeout(again); again = setTimeout(() => ScrollTrigger.refresh(), 200); });
  grown.observe(document.body);
  // Links within the page. A plain #link makes a history entry Next.js doesn't recognise, and Back would then do nothing.
  const follow = (e: MouseEvent) => {
    const hash = (e.target as Element).closest?.<HTMLAnchorElement>('a[href^="#"]')?.hash, el = hash && document.getElementById(hash.slice(1));
    if (!el || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (hash !== location.hash) history.pushState(null, "", hash);
    el.tabIndex = -1; // the keyboard carries on from here
    el.focus({ preventScroll: true });
    if (lenis) lenis.scrollTo(el, { duration: 1.8 }); else el.scrollIntoView();
  };
  document.addEventListener("click", follow);
  return () => { document.removeEventListener("click", follow); grown.disconnect(); clearTimeout(again); gsap.ticker.remove(tick); lenis?.destroy(); lenis = null; };
}

/** Jumps to a place on the page. Lenis has to be told, or it glides back to where it was. */
export function jumpTo(y: number) {
  scrollTo(0, y);
  lenis?.scrollTo(y, { immediate: true, force: true });
}
/** Bars marked data-grow draw themselves when they come into view. Call it inside a gsap.context. */
export function growBars() {
  if (calm()) return;
  gsap.utils.toArray<HTMLElement>("[data-grow]").forEach((el) =>
    gsap.from(el, { scaleX: 0, transformOrigin: "0 50%", duration: 1.3, ease: "expo.out", scrollTrigger: { trigger: el, start: "top 92%" } }));
}
