import assert from "node:assert/strict";
import { test } from "node:test";
import { addFinal, addTrade, group, mergeTrades } from "./bars.ts";

const M = 1_790_000_040; // a whole minute
const trade = (sec, price, id = 1) => ({ id, price, usd: 10, buy: true, at: (M + sec) * 1000 });
const bar = (min, close, final = true) => ({ t: M + min * 60, open: close, high: close + 1, low: close - 1, close, usd: 5, trades: 2, final });

test("trades build the minute they happened in, then start the next one", () => {
  const bars = [];
  [trade(1, 100), trade(20, 105), trade(59, 98), trade(60, 99)].forEach((t) => addTrade(bars, t));
  assert.deepEqual(bars, [
    { t: M, open: 100, high: 105, low: 98, close: 98, usd: 30, trades: 3 },
    { t: M + 60, open: 99, high: 99, low: 99, close: 99, usd: 10, trades: 1 },
  ]);
});

test("the pipeline's candle replaces the live one, and later trades don't change it", () => {
  const bars = [];
  [trade(1, 100), trade(61, 101)].forEach((t) => addTrade(bars, t));
  addFinal(bars, bar(0, 100.5));
  assert.equal(bars.length, 2);
  assert.equal(bars[0].close, 100.5);
  addFinal(bars, bar(1, 102));
  addTrade(bars, trade(119, 500));
  addTrade(bars, trade(30, 500));
  assert.equal(bars[1].high, 103);
});

test("a candle that arrives out of order lands in its place", () => {
  const bars = [bar(0, 1), bar(2, 3)];
  addFinal(bars, bar(1, 2));
  assert.deepEqual(bars.map((b) => b.close), [1, 2, 3]);
});

test("longer bars use the database for finished ones and the minutes for the rest, never both", () => {
  const start = Math.ceil(M / 300) * 300;
  const at = (k) => ({ ...bar(0, k), t: start + k * 60, final: k < 7 }); // minutes 0-6 finished, 7 still going
  const minutes = Array.from({ length: 8 }, (_, k) => at(k));
  const older = [{ ...bar(0, 50), t: start, trades: 99 }, { ...bar(0, 60), t: start + 300, trades: 99 }]; // the second is half done
  const out = group(minutes, older, 5, 10);
  assert.deepEqual(out.map((b) => b.t), [start, start + 300]);
  assert.equal(out[0].trades, 99);
  assert.equal(out[1].trades, 6); // minutes 5, 6 and 7
  assert.equal(out[1].close, 7);
});

test("a trade seen in both lists counts once", () => {
  assert.deepEqual(mergeTrades([trade(1, 1, 5), trade(1, 1, 7)], [trade(1, 1, 7), trade(1, 1, 6)]).map((t) => t.id), [7, 6, 5]);
});
