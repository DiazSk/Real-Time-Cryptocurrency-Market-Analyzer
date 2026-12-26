/** Stands in for a CoinGecko section when it has no answer and none is remembered. */
export function CoinGeckoDown({ what }: { what: string }) {
  return (
    <p className="border-y py-6 text-sm leading-relaxed text-muted-foreground">
      {`${what} didn't load: CoinGecko's free tier is limiting us or not answering. Our own live prices don't depend on it. Reload in a minute.`}
    </p>
  );
}
