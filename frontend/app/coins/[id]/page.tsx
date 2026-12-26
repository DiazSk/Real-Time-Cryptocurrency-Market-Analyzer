import type { Metadata } from "next";
import { connection } from "next/server";
import { OurCoin, WideCoin } from "@/components/CoinPage";
import { api, orNothing } from "@/lib/api";
import { byId } from "@/lib/coins";
import { orNull } from "@/lib/coingecko";
import { getFacts, getNext } from "@/lib/world";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const name = byId(id)?.name ?? (await orNull(getFacts(id)))?.face.name;
  return name ? { title: `${name} price`, description: `${name} right now: price, chart, trading activity and where it trades.` } : {};
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  await connection();
  const coin = byId(id);
  if (!coin) {
    const [facts, next] = await Promise.all([getFacts(id), getNext(id)]);
    return <WideCoin key={id} facts={facts} next={next} />;
  }
  // CoinGecko's part may be missing; what our pipeline measures still shows.
  const [facts, next, first] = await Promise.all([orNull(getFacts(id)), getNext(id), orNothing(api.overview)]);
  return <OurCoin key={id} coin={coin} facts={facts} next={next} first={first} />;
}
