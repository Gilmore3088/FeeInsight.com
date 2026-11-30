// One-to-one pairing of key lines with reader fees that gives the best total, not the first
// good pair found. Plain code, no model. Used by the scorer (score.ts) so one reader fee cannot
// take a key line that another reader fee needed. The Hungarian method, O(n^3).

/** An allowed pair and what it is worth. Pairs that are not listed are never made. */
export interface Edge { row: number; col: number; weight: number }

/** The set of allowed pairs with the highest total weight, each row and column used at most once.
 * Weights must be positive. Returns the chosen edges, in row order. */
export function bestPairs(rows: number, cols: number, edges: Edge[]): Edge[] {
  const n = Math.max(rows, cols);
  if (n === 0 || edges.length === 0) return [];
  // Cost matrix for a minimum-cost assignment: an allowed pair costs minus its weight; anything
  // else costs 0, which is the same as leaving that row or column unpaired.
  const cost = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const byCell = new Map<number, Edge>();
  for (const e of edges) {
    if (!(e.weight > 0)) throw new Error(`a pair's weight must be positive, got ${e.weight}`);
    const cell = e.row * n + e.col;
    const seen = byCell.get(cell);
    if (!seen || e.weight > seen.weight) { byCell.set(cell, e); cost[e.row][e.col] = -e.weight; }
  }

  const u = new Array<number>(n + 1).fill(0), v = new Array<number>(n + 1).fill(0);
  const p = new Array<number>(n + 1).fill(0), way = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(n + 1).fill(Infinity);
    const used = new Array<boolean>(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity, j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }

  const chosen: Edge[] = [];
  for (let j = 1; j <= n; j++) {
    const e = p[j] ? byCell.get((p[j] - 1) * n + (j - 1)) : undefined;
    if (e) chosen.push(e);
  }
  return chosen.sort((a, b) => a.row - b.row);
}
