// Twin rows, plain code shared by Knox and Darwin. An account has one monthly maintenance fee at
// one price: when one institution's fees hold two monthly_maintenance rows for the same named
// account at the same price, it is one fee printed twice (on the account's own page and again in
// the fee table), not two fees. Only a named account joins rows; rows with no product are never
// joined, since nothing says they belong to one account. Other families are left alone: one
// account can carry two different overdraft or NSF fees at the same price.

import type { FeeRecord } from './record.ts';

export const TWIN_FAMILY = 'monthly_maintenance';

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The key two twin rows share, or null when the row cannot have a twin by this rule. `product`
 * is the account the row belongs to: the recorded product, or one printed in the text. */
export function accountFeeKey(family: string | undefined, record: FeeRecord, product: string | null): string | null {
  if (family !== TWIN_FAMILY || !product || !plain(product)) return null;
  const price = [record.priceKind, record.amountUsd, record.amountMaxUsd, record.ratePct].join('|');
  return [record.institutionId, price, plain(product)].join('|');
}

/** For each row, the index of the row it is a twin of, or null when it is the one kept. Of a
 * group of twins the first row with a recorded product is kept (the fuller record), else the
 * first row. */
export function twinsOf<T>(items: T[], keyOf: (t: T) => string | null, hasProduct: (t: T) => boolean): (number | null)[] {
  const keeper = new Map<string, number>();
  items.forEach((t, i) => {
    const key = keyOf(t);
    if (key == null) return;
    const at = keeper.get(key);
    if (at === undefined || (!hasProduct(items[at]) && hasProduct(t))) keeper.set(key, i);
  });
  return items.map((t, i) => {
    const key = keyOf(t);
    const at = key == null ? undefined : keeper.get(key);
    return at === undefined || at === i ? null : at;
  });
}
