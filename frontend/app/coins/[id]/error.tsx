"use client";

import { startTransition, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, RotateCw, Timer } from "lucide-react";

/** Coin page failure. CoinGecko's free tier rate limit gets a countdown. */
export default function CoinDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();
  const retryMatch = error.digest?.match(/^rate-limit;(\d+)/) ?? null;
  const isRateLimit = retryMatch !== null;
  const [secondsLeft, setSecondsLeft] = useState(retryMatch ? parseInt(retryMatch[1], 10) : 0);

  useEffect(() => {
    const id = setInterval(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, []);

  // reset() alone re-renders the failed answer; refresh() asks the server again.
  const retry = () =>
    startTransition(() => {
      router.refresh();
      reset();
    });

  const Icon = isRateLimit ? Timer : CircleAlert;
  const waiting = isRateLimit && secondsLeft > 0;

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-16">
      <div className="surface w-full max-w-md p-8 text-center">
        <Icon className="mx-auto text-muted-foreground" size={28} strokeWidth={1.5} aria-hidden />
        <h1 className="mt-4 heading">
          {isRateLimit ? "CoinGecko rate limit reached" : "This coin didn't load"}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {isRateLimit
            ? "Coin details come from CoinGecko's free tier, which just asked us to slow down. Our own live data is unaffected."
            : "Fetching coin details from CoinGecko failed. It's usually temporary."}
        </p>
        <button type="button" onClick={retry} disabled={waiting} className="pill mt-6">
          <RotateCw size={14} strokeWidth={1.75} aria-hidden />
          {waiting ? <span className="num">Try again in {secondsLeft} s</span> : "Try again"}
        </button>
      </div>
    </main>
  );
}
