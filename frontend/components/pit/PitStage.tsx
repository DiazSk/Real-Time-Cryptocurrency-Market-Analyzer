"use client";

import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SIDES, sideOf } from "@/lib/jackets";
import type { PitScene, StepCandle, View } from "./scene";

gsap.registerPlugin(ScrollTrigger);

export type PitHandle = {
  trade: (symbol: string, time: number, price: number, up: boolean) => void;
  seed: (symbol: string, trades: { time: number; value: number }[]) => void;
  fill: (symbol: string, minute: number, count: number) => void;
  candles: (symbol: string, list: StepCandle[]) => void;
};

/** Camera marks, one per chapter of the story. */
const fromTheDoor = (wide: boolean, stage: HTMLElement): Partial<View> => {
  if (wide) return { distance: 49 * Math.max(1, (1.6 * innerHeight) / innerWidth), y: 12.4 };
  // Higher when the browser's toolbar covers part of the stage, so the hero text below stays clear.
  const covered = Math.max(0, stage.clientHeight - innerHeight) / stage.clientHeight;
  return { distance: 46 * Math.min(1.45, Math.max(1, 1 + (innerWidth / innerHeight - 0.47) * 3)), elevation: 0.95, y: 2 - 45 * covered };
};
const onTheFloor = (wide: boolean): Partial<View> => ({
  azimuth: wide ? 0.08 : 0, elevation: -0.06, distance: wide ? 7.6 : 7, x: wide ? 0.2 : 0, y: wide ? 4.1 : 4.8, z: -4.4, fov: wide ? 52 : 62, fit: 0,
});
const fromAbove = (wide: boolean, stage: HTMLElement): Partial<View> => {
  const view = { azimuth: 0, elevation: 1.53, distance: 57.5, x: -8, y: 0, z: -1.2, fov: 30, fit: 1 };
  if (wide) return view;
  // Centred in what the text leaves free, and smaller if that is less than its height (0.93 of the width).
  const text = stage.querySelector<HTMLElement>('[data-chapter="2"] p')!;
  const top = text.offsetTop + text.offsetHeight + (text.offsetParent as HTMLElement).offsetTop;
  const shrink = Math.max(1, (0.93 * innerWidth) / (stage.clientHeight - top - 24));
  return { ...view, distance: 53 * shrink, x: 0, z: (-16.5 * shrink * top) / innerWidth };
};
const fromTheSide = (wide: boolean): Partial<View> => ({
  azimuth: -Math.PI / 2 + 0.16, elevation: 0.09, distance: 20, x: 0, y: 4.3, z: wide ? -9.7 : -7.2, fov: 30, fit: 0.7, isolate: 1, candles: 1,
});

/** Steps that get a label in the "every step is a minute" chapter. */
const LABELS = [0, 3, 6, 9];

/**
 * The pit: a fixed canvas behind the story, its camera scrubbed by scroll.
 * `story` is the tall section whose scroll progress drives the camera.
 */
export function PitStage({
  ref, story, symbol, onPick,
}: {
  ref: Ref<PitHandle>;
  story: React.RefObject<HTMLElement | null>;
  symbol: string;
  onPick: (symbol: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const scene = useRef<PitScene | null>(null);
  const symbolRef = useRef(symbol);
  // Trades and history that arrive before the model is ready.
  const waiting = useRef<((s: PitScene) => void)[]>([]);

  useImperativeHandle(ref, () => {
    const send = (fn: (s: PitScene) => void) => {
      if (scene.current) fn(scene.current);
      else if (waiting.current.length < 2000) waiting.current.push(fn);
    };
    return {
      trade: (s, time, price, up) => send((p) => p.trade(sideOf(s), time, price, up)),
      seed: (s, trades) => send((p) => p.seed(sideOf(s), trades)),
      fill: (s, minute, count) => send((p) => p.fill(sideOf(s), minute, count)),
      candles: (s, list) => send((p) => p.setCandles(sideOf(s), list)),
    };
  }, []);

  useEffect(() => {
    symbolRef.current = symbol;
    scene.current?.select(sideOf(symbol));
  }, [symbol]);

  useEffect(() => {
    const el = canvas.current!;
    const root = document.documentElement;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let cancelled = false;
    let cleanup = () => {};

    const font = getComputedStyle(root).getPropertyValue("--font-shoulders") || "sans-serif";
    // The rim signs are painted from the web font, so it has to be there first.
    // three.js is most of this page's JavaScript, so it loads after the price is on screen.
    Promise.all([import("./scene"), document.fonts.load(`800 40px ${font}`).catch(() => [])]).then(async ([{ HERO_VIEW, PitScene }]) => {
      await new Promise((done) => setTimeout(done)); // loading three.js was a long task already
      if (cancelled) return;
      let pit: PitScene;
      try {
        pit = new PitScene(el, { font, still, small: innerWidth < 768 });
      } catch {
        root.dataset.webgl = "off"; // no WebGL: the price, the story and the terminal still work
        return;
      }
      cleanup = () => pit.dispose();
      await pit.build();
      if (cancelled) return;
      scene.current = pit;
      Object.assign(pit.view, fromTheDoor(innerWidth >= 1024, el.parentElement!));
      pit.select(sideOf(symbolRef.current));
      waiting.current.splice(0).forEach((fn) => fn(pit));

      const night = () => pit.setNight(root.dataset.theme === "dark");
      night();
      const theme = new MutationObserver(night);
      theme.observe(root, { attributeFilter: ["data-theme"] });
      let [w, h] = [0, 0];
      const size = new ResizeObserver(() => {
        [w, h] = [el.clientWidth, el.clientHeight];
        pit.resize();
      });
      size.observe(el);
      // The strip left behind the header doesn't count as being seen.
      const seen = new IntersectionObserver(([e]) => (e.isIntersecting ? pit.start() : pit.stop()), { rootMargin: "-64px 0px 0px" });
      seen.observe(el);

      const marks = labels.current;
      pit.onFrame = () => {
        if (marks?.style.visibility !== "inherit") return; // GSAP's autoAlpha: shown
        LABELS.forEach((step, i) => {
          const p = pit.project(step);
          (marks.children[i] as HTMLElement).style.transform =
            `translate(${p.x * w}px, ${p.y * h}px) translate(${-50 * pit.view.candles}%, -50%)`;
        });
        marks.style.setProperty("--lead", String(1 - pit.view.candles));
      };

      const rides = gsap.matchMedia(story.current ?? undefined);
      if (!still) rides.add({ wide: "(min-width: 1024px)", narrow: "(max-width: 1023.98px)" }, (ctx) => {
        const wide = !!ctx.conditions?.wide;
        const stage = canvas.current!.parentElement!;
        const door = { ...HERO_VIEW, ...fromTheDoor(wide, stage) };
        Object.assign(pit.view, door);
        const arrive = gsap.from(pit.view, { distance: 80, elevation: 1.2, azimuth: -1.1, duration: 2.4, ease: "expo.out" });

        const tl = gsap.timeline({
          defaults: { ease: "power2.inOut", duration: 1 },
          scrollTrigger: { trigger: story.current, start: "top top", end: "bottom bottom", scrub: 0.8,
            onUpdate: (s) => void (s.progress > 0.004 && arrive.kill()) },
        });
        // Each headline arrives the way its subject moves: dropped in, stepping back, growing from the floor.
        const entrances: gsap.TweenVars[] = [
          { yPercent: -70, rotation: -2 },
          { scale: 1.6, transformOrigin: "0% 100%" },
          { scaleY: 0, transformOrigin: "50% 100%" },
        ];
        const say = (i: number, at: number) => {
          const c = `[data-chapter="${i}"]`;
          tl.fromTo(`${c} h2 > span`, { autoAlpha: 0, ...entrances[i - 1] },
            { autoAlpha: 1, yPercent: 0, rotation: 0, scale: 1, scaleY: 1, duration: 0.3, stagger: 0.05, ease: "power3.out" }, at)
            .fromTo(`${c} p`, { autoAlpha: 0, y: 24 }, { autoAlpha: 1, y: 0, duration: 0.35, ease: "power3.out" }, at + 0.15);
          if (i < 3) tl.to(c, { autoAlpha: 0, y: -60, duration: 0.3, ease: "power2.in" }, at + 1.05);
        };
        tl.to("[data-hero]", { autoAlpha: 0, yPercent: -14, duration: 0.45, ease: "power2.in" }, 0)
          .fromTo(pit.view, { ...door }, { ...door, ...onTheFloor(wide), immediateRender: false }, 0);
        say(1, 0.7);
        tl.to(pit.view, { ...fromAbove(wide, stage) }, 1.75)
          .fromTo(labels.current, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.25 }, 2.55);
        say(2, 2.45);
        tl.to(labels.current, { autoAlpha: 0, duration: 0.2 }, 3.4)
          .to(labels.current, { autoAlpha: 1, duration: 0.25 }, 4.7)
          .to(pit.view, { ...fromTheSide(wide), duration: 1.3 }, 3.5);
        say(3, 4.35);
        tl.to({}, { duration: 0.6 });
      });

      cleanup = () => {
        rides.revert();
        theme.disconnect();
        size.disconnect();
        seen.disconnect();
        pit.dispose();
        scene.current = null;
      };
      if (process.env.NODE_ENV !== "production") Object.assign(window, { pit });
    });

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [story]);

  const at = (e: React.PointerEvent | React.MouseEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2] as const;
  };

  return (
    <>
      <canvas
        ref={canvas}
        className="absolute inset-0 size-full [[data-webgl=off]_&]:hidden"
        role="img"
        aria-label={`A trading pit with one side per coin. ${symbol} faces you. Each figure is one trade from the last ten minutes, up to 72 a minute.`}
        onPointerMove={(e) => scene.current?.point(...at(e))}
        onClick={(e) => {
          const side = scene.current?.pick(...at(e)) ?? -1;
          if (side >= 0) onPick(SIDES[side]);
        }}
      />
      <div ref={labels} className="pit-labels" aria-hidden>
        {LABELS.map((step) => (
          <span key={step} className={step === 0 || step === 9 ? undefined : "max-lg:hidden"}>{step === 0 ? "now" : `${step} min ago`}</span>
        ))}
      </div>
    </>
  );
}
