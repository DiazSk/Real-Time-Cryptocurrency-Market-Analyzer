export type Tile = { i: number; x: number; y: number; w: number; h: number };

/** Fills a rectangle with tiles whose area follows `sizes`, keeping each as square as it can (squarified treemap). */
export function treemap(sizes: number[], W: number, H: number): Tile[] {
  const total = sizes.reduce((n, v) => n + v, 0), out: Tile[] = [];
  let left = sizes.map((v, i) => ({ i, a: (v / total) * W * H })), x = 0, y = 0, w = W, h = H;
  const worst = (row: typeof left, side: number) => {
    const s = row.reduce((n, r) => n + r.a, 0);
    return Math.max(...row.map((r) => Math.max((side * side * r.a) / (s * s), (s * s) / (side * side * r.a))));
  };
  while (left.length) {
    const side = Math.min(w, h);
    let n = 1;
    while (n < left.length && worst(left.slice(0, n + 1), side) <= worst(left.slice(0, n), side)) n++;
    const row = left.slice(0, n), thick = row.reduce((s, r) => s + r.a, 0) / side;
    let at = 0;
    for (const r of row) {
      const long = r.a / thick;
      out.push(w >= h ? { i: r.i, x, y: y + at, w: thick, h: long } : { i: r.i, x: x + at, y, w: long, h: thick });
      at += long;
    }
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    left = left.slice(n);
  }
  return out;
}
