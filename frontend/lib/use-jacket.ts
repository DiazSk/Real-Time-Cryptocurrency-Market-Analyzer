"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";
import { jacketOf } from "./jackets";

/**
 * Put the page in a coin's jacket. The colour opens as an octagon from the last
 * place the visitor pressed, then becomes the ground.
 */
export function useJacket(symbol: string) {
  const press = useRef({ x: 0.5, y: 0.6 });

  useEffect(() => {
    const note = (e: PointerEvent) => {
      press.current = { x: e.clientX / innerWidth, y: e.clientY / innerHeight };
    };
    addEventListener("pointerdown", note, { passive: true });
    return () => removeEventListener("pointerdown", note);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const { day, night } = jacketOf(symbol);
    const settle = () => {
      root.style.setProperty("--jacket-day", day);
      root.style.setProperty("--jacket-night", night);
    };
    if (root.style.getPropertyValue("--jacket-day") === day) return;
    const wipe = document.getElementById("wipe");
    if (!wipe || matchMedia("(prefers-reduced-motion: reduce)").matches) return settle();

    wipe.style.backgroundColor = root.dataset.theme === "dark" ? night : day;
    const { x, y } = press.current;
    const tween = gsap.fromTo(
      wipe,
      { "--r": "0vmax" },
      {
        "--r": "150vmax", duration: 1.1, ease: "expo.inOut",
        onStart: () => {
          root.toggleAttribute("data-wiping", true);
          gsap.set(wipe, { "--x": `${x * 100}vw`, "--y": `${y * 100}vh`, visibility: "visible" });
        },
        onComplete: () => {
          settle();
          root.toggleAttribute("data-wiping", false);
          gsap.set(wipe, { visibility: "hidden" });
        },
      },
    );
    return () => {
      if (tween.progress() < 1) settle();
      root.toggleAttribute("data-wiping", false);
      tween.kill();
    };
  }, [symbol]);
}
