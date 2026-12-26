import Link from "next/link";
import css from "@/components/site.module.css";

export default function NotFound() {
  return (
    <main className={css.notice}>
      <h1>There&apos;s nothing at this address</h1>
      <p>The coin may have been renamed or removed from CoinGecko, or the link has a typo.</p>
      <Link href="/" className={css.primary}>Back to the market</Link>
    </main>
  );
}
