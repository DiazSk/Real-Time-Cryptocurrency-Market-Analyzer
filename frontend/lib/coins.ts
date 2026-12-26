/** The eight coins the pipeline follows. `id` is the CoinGecko id and the page address; `s` is the symbol our API uses. */
export type Coin = { s: string; id: string; name: string; icon: string; color: string; about: string };

const coin = (s: string, id: string, name: string, color: string, about: string): Coin => ({
  s,
  id,
  name,
  color,
  about,
  icon: `/coins/${s.toLowerCase()}.svg`,
});

export const COINS: Coin[] = [
  coin("BTC", "bitcoin", "Bitcoin", "#f7931a", "The first cryptocurrency, running since January 2009. New coins go to the computers that secure the network, and there will never be more than 21 million."),
  coin("ETH", "ethereum", "Ethereum", "#7f8cff", "Runs programs called smart contracts, and most crypto apps and tokens are built on it. Ether pays for every action on the network. Launched in 2015, with no fixed supply limit."),
  coin("SOL", "solana", "Solana", "#19e6b0", "A network for crypto apps, built for speed and low fees. Launched in 2020. SOL pays for transactions and is staked to help secure the network."),
  coin("XRP", "ripple", "XRP", "#c4cfdb", "The currency of the XRP Ledger, which launched in 2012 to settle payments in seconds. All 100 billion were created at the start, and the company Ripple holds a large share."),
  coin("ADA", "cardano", "Cardano", "#2f6bff", "The currency of Cardano, a smart contract network developed from peer-reviewed research. Launched in 2017, secured by staking, and capped at 45 billion."),
  coin("DOGE", "dogecoin", "Dogecoin", "#e5bd4a", "Started in 2013 as a joke about a Shiba Inu meme and became one of the best-known coins. It is mined like Bitcoin, with 5 billion new coins every year and no limit."),
  coin("AVAX", "avalanche-2", "Avalanche", "#ff3d46", "The currency of Avalanche, which lets projects run their own connected blockchains. Launched in 2020. Transaction fees are destroyed, and supply is capped at 720 million."),
  coin("POL", "polygon-ecosystem-token", "Polygon", "#9358ff", "The token of Polygon, a network that makes Ethereum transactions cheaper and faster. It replaced the older MATIC token in 2024."),
];

export const bySymbol = (s: string) => COINS.find((c) => c.s === s)!;
export const byId = (id: string) => COINS.find((c) => c.id === id);
