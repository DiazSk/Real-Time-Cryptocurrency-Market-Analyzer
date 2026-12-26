/**
 * Trading-floor firms wore coloured jackets so runners could find their traders.
 * Here each tracked coin wears one. Choosing a coin floods the page with its colour.
 * `day` carries ink text at 7:1 or better; `night` carries white at 10:1 or better.
 */
export type Jacket = { day: string; night: string };

export const JACKETS: Record<string, Jacket> = {
  BTC: { day: "#FFB800", night: "#2B1D00" },
  ETH: { day: "#93A5FF", night: "#141B3D" },
  SOL: { day: "#3FDDA6", night: "#04291D" },
  XRP: { day: "#C3CDD6", night: "#1A2127" },
  ADA: { day: "#5CC2FF", night: "#04263B" },
  DOGE: { day: "#F2E24B", night: "#262200" },
  AVAX: { day: "#FF8371", night: "#3A0F09" },
  POL: { day: "#D59BFF", night: "#2A123D" },
};

/** The order the coins stand in around the pit, clockwise. */
export const SIDES = ["BTC", "ETH", "SOL", "XRP", "ADA", "DOGE", "AVAX", "POL"] as const;

export const jacketOf = (symbol: string): Jacket => JACKETS[symbol] ?? JACKETS.BTC;
export const sideOf = (symbol: string) => (SIDES as readonly string[]).indexOf(symbol);

/** Steps in the pit. Step 0 is the minute in progress, step 9 is nine minutes ago. */
export const STEPS = 10;
/** Figures that fit on one step of one side. A busier minute shows a full step. */
export const STEP_CAPACITY = 72;
