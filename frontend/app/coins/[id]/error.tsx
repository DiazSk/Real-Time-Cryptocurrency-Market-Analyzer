"use client";

import { useRouter } from "next/navigation";
import { startTransition, useEffect, useState } from "react";
import css from "@/components/site.module.css";

/** Only for coins our pipeline doesn't follow: their whole page comes from CoinGecko, whose free tier has a rate limit. */
export default function CoinError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  const limited = error.digest?.match(/^rate-limit;(\d+)/);
  const [left, setLeft] = useState(limited ? Number(limited[1]) : 0);
  useEffect(() => {
    const t = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => clearInterval(t);
  }, []);
  // reset() alone shows the failed answer again; refresh() asks the server for a new one.
  const retry = () => startTransition(() => { router.refresh(); reset(); });
  return (
    <main className={css.notice}>
      <h1>{limited ? "CoinGecko asked us to slow down" : "This coin didn't load"}</h1>
      <p>{limited ? "This page comes from CoinGecko, which limits how often we may ask. The eight coins our own pipeline follows aren't affected." : "This page comes from CoinGecko, and the request failed. It's usually temporary."}</p>
      <button className={css.primary} onClick={retry} disabled={left > 0}>{left > 0 ? `Try again in ${left} s` : "Try again"}</button>
    </main>
  );
}
