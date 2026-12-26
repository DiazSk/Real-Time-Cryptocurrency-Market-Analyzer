import { connection } from "next/server";
import { Suspense } from "react";
import { Home } from "@/components/Home";
import css from "@/components/site.module.css";
import { WiderMarket } from "@/components/WiderMarket";
import { api, orNothing } from "@/lib/api";
import { STUDY } from "@/lib/week";
import { getWorld } from "@/lib/world";

const Wider = async () => <WiderMarket world={await getWorld()} />;

export default async function Page() {
  await connection(); // live figures: never rendered at build time
  const [first, week] = await Promise.all([orNothing(api.overview), orNothing(api.week)]);
  return <Home first={first} week={week ?? STUDY} wider={<Suspense fallback={<section id="wider" className={`${css.wider} ${css.later}`}><h2>Asking CoinGecko about the wider market</h2></section>}><Wider /></Suspense>} />;
}
