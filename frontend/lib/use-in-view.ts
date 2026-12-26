"use client";

import { useEffect, useRef, useState } from "react";

/** Is this element on screen, or nearly? For work that only matters when someone can see it. `once`: has it ever been? */
export function useInView<T extends Element>({ margin = "160px", once = false } = {}) {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const seen = new IntersectionObserver(([e]) => {
      setInView(e.isIntersecting);
      if (once && e.isIntersecting) seen.disconnect();
    }, { rootMargin: margin });
    seen.observe(ref.current!);
    return () => seen.disconnect();
  }, [margin, once]);
  return [ref, inView] as const;
}
