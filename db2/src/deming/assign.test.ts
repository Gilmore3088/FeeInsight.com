import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestPairs } from './assign.ts';

const total = (es: { weight: number }[]) => es.reduce((s, e) => s + e.weight, 0);

test('should_choose_the_best_total_not_the_best_first_pair', () => {
  const chosen = bestPairs(2, 2, [
    { row: 0, col: 0, weight: 10 }, { row: 0, col: 1, weight: 9 }, { row: 1, col: 0, weight: 8 },
  ]);
  assert.equal(total(chosen), 17); // 0-1 and 1-0, not 0-0 alone
  assert.deepEqual(chosen.map((e) => [e.row, e.col]), [[0, 1], [1, 0]]);
});

test('should_use_each_row_and_column_at_most_once_and_only_listed_pairs', () => {
  const chosen = bestPairs(3, 2, [{ row: 0, col: 0, weight: 5 }, { row: 1, col: 0, weight: 4 }, { row: 2, col: 1, weight: 1 }]);
  assert.equal(new Set(chosen.map((e) => e.row)).size, chosen.length);
  assert.equal(new Set(chosen.map((e) => e.col)).size, chosen.length);
  assert.deepEqual(chosen.map((e) => [e.row, e.col]), [[0, 0], [2, 1]]);
});

test('should_handle_no_pairs_and_more_columns_than_rows', () => {
  assert.deepEqual(bestPairs(0, 3, []), []);
  assert.deepEqual(bestPairs(1, 3, [{ row: 0, col: 2, weight: 1 }]).map((e) => e.col), [2]);
});

test('should_match_brute_force_on_random_small_cases', () => {
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let n = 0; n < 200; n++) {
    const rows = 1 + Math.floor(rand() * 4), cols = 1 + Math.floor(rand() * 4);
    const edges = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (rand() < 0.6) edges.push({ row: r, col: c, weight: 1 + Math.floor(rand() * 9) });
    let best = 0;
    const walk = (r: number, used: Set<number>, sum: number) => {
      if (r === rows) { best = Math.max(best, sum); return; }
      walk(r + 1, used, sum);
      for (const e of edges) if (e.row === r && !used.has(e.col)) walk(r + 1, new Set([...used, e.col]), sum + e.weight);
    };
    walk(0, new Set(), 0);
    assert.equal(total(bestPairs(rows, cols, edges)), best);
  }
});

test('should_refuse_a_weight_that_is_not_positive', () => {
  assert.throws(() => bestPairs(1, 1, [{ row: 0, col: 0, weight: 0 }]));
});
