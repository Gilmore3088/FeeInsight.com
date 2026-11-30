// Twin rows, plain code (Darwin applies it and reports every twin; Knox drops only exact
// reprints). An account has one monthly maintenance fee at one price: when one institution's kept
// fees hold two monthly_maintenance rows that record the same account at the same price, it is
// one fee printed twice (on the account's own page and again in the fee table), not two fees.
// Only a recorded account joins rows; rows with no product are never joined. A group never holds
// two rows that name different audiences. Other families are left alone: one account can
// carry two different overdraft or NSF fees at the same price.

import type { FeeRecord } from './record.ts';

export const TWIN_FAMILY = 'monthly_maintenance';
const NAMED_AUDIENCES = new Set(['consumer', 'business', 'both']);

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The key two twin rows share, or null when the row cannot have a twin by this rule. */
export function accountFeeKey(family: string | undefined, record: FeeRecord): string | null {
  const product = record.product;
  if (family !== TWIN_FAMILY || !product || !plain(product)) return null;
  const price = [record.priceKind, record.amountUsd, record.amountMaxUsd, record.ratePct].join('|');
  return [record.institutionId, price, plain(product)].join('|');
}

/** Two rows can be one fee only when they do not name different audiences. */
export function sameAudience(a: FeeRecord, b: FeeRecord): boolean {
  const x = a.audience, y = b.audience;
  return !(NAMED_AUDIENCES.has(x) && NAMED_AUDIENCES.has(y) && x !== y);
}

/** For each row, the index of the row it is a twin of, or null when it is kept. Rows are taken
 * in a fixed order (document id, then the order given), so the same input always keeps the same
 * row: the first of each group, whatever order documents finished in. */
export function twinsOf<T>(items: T[], view: (t: T) => { family?: string; record: FeeRecord } | null): (number | null)[] {
  const order = items.map((_, i) => i).sort((i, j) => {
    const a = view(items[i])?.record.sourceDocumentId ?? 0, b = view(items[j])?.record.sourceDocumentId ?? 0;
    return a - b || i - j;
  });
  // Each key holds groups of rows; a row joins a group only when it clashes with no member's
  // named audience, else it starts a group of its own. The first row of a group is kept.
  const groups = new Map<string, number[][]>();
  const out: (number | null)[] = items.map(() => null);
  for (const i of order) {
    const v = view(items[i]);
    const key = v && accountFeeKey(v.family, v.record);
    if (!v || key == null) continue;
    const list = groups.get(key) ?? [];
    const group = list.find((g) => g.every((k) => sameAudience(view(items[k])!.record, v.record)));
    if (group) { group.push(i); out[i] = group[0]; } else groups.set(key, [...list, [i]]);
  }
  return out;
}
