import assert from "node:assert/strict";
import { test } from "node:test";
import { treemap } from "./treemap.ts";

test("tiles fill the rectangle and their areas follow the sizes", () => {
  const sizes = [50, 20, 10, 10, 5, 3, 2], tiles = treemap(sizes, 800, 400);
  assert.equal(tiles.length, sizes.length);
  for (const t of tiles) {
    assert.ok(Math.abs(t.w * t.h - (sizes[t.i] / 100) * 320_000) < 1);
    assert.ok(t.x > -1e-6 && t.y > -1e-6 && t.x + t.w < 800.001 && t.y + t.h < 400.001);
  }
});
