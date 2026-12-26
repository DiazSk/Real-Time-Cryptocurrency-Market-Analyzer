"use server";

import { getYear, orNull } from "./coingecko";

/** A year of daily prices, asked for only when someone opens that range. */
export async function fetchYear(id: string): Promise<{ t: number; v: number }[] | null> {
  if (typeof id !== "string" || !/^[\w.-]{1,100}$/.test(id)) return null;
  const year = await orNull(getYear(id));
  return year && year.prices.map(([t, v]) => ({ t, v: Number(v.toPrecision(6)) }));
}
