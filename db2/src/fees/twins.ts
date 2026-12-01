// Twin rows, plain code (Darwin applies it and reports every twin; Knox drops only exact
// reprints). An account has one monthly maintenance fee at one price: when one institution's kept
// fees hold two monthly_maintenance rows that record the same account at the same price, it is
// one fee printed twice (on the account's own page and again in the fee table), not two fees.
// Only a recorded account joins rows; rows with no product are never joined. A group never holds
// two rows that name different audiences. This rule leaves other families alone: one account can
// carry two different overdraft or NSF fees at the same price. Separately, any fee printed again
// in another document of the institution, with the same type, price and name, is one fee
// (reprintsOf).

import { priceKey, type FeeRecord } from './record.ts';
import { ACCOUNT_FEE_FAMILIES } from './families.ts';

export const TWIN_FAMILY = 'monthly_maintenance';
const NAMED_AUDIENCES = new Set(['consumer', 'business', 'both']);

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The key two twin rows share, or null when the row cannot have a twin by this rule. */
export function accountFeeKey(family: string | undefined, record: FeeRecord): string | null {
  const product = record.product;
  if (family !== TWIN_FAMILY || !product || !plain(product)) return null;
  return [record.institutionId, priceKey(record), plain(product)].join('|');
}

/** Two rows can be one fee only when they do not name different audiences. */
export function sameAudience(a: FeeRecord, b: FeeRecord): boolean {
  const x = a.audience, y = b.audience;
  return !(NAMED_AUDIENCES.has(x) && NAMED_AUDIENCES.has(y) && x !== y);
}

type View = { family?: string; record: FeeRecord } | null;

/** For each row, the index of the row it is a twin of, or null when it is kept. Rows are taken
 * in a fixed order (document id, then the order given), so the same input always keeps the same
 * row: the first of each group, whatever order documents finished in. */
export function twinsOf<T>(items: T[], view: (t: T) => View): (number | null)[] {
  return grouped(items, view, (v) => accountFeeKey(v.family, v.record), (_first, member, row) => sameAudience(member, row));
}

// Filler words that do not say which fee a name is.
const FILLER = new Set(['fee', 'fees', 'charge', 'charges', 'service', 'the', 'and', 'for', 'per', 'each', 'of', 'a', 'an']);

/** The key two reprints share: the institution, the type, the price and the words of the name
 * (letters only, filler left out, in any order). Null when the name has no such word, and for a
 * fee on the deposit account itself (monthly maintenance, minimum balance, dormant, early
 * closure): every account prints its own "Maintenance Fee", often at one price, so only a
 * recorded account can join those (twinsOf). */
export function reprintKey(family: string | undefined, record: FeeRecord): string | null {
  const words = [...new Set(plain(record.feeName.replace(/[^A-Za-z ]+/g, ' ')).split(' ').filter((w) => w.length > 1 && !FILLER.has(w)))].sort();
  if (!family || !words.length || (ACCOUNT_FEE_FAMILIES as readonly string[]).includes(family)) return null;
  return [record.institutionId, family, priceKey(record), words.join(' ')].join('|');
}

/** Two rows can be one fee printed twice only when neither names a product or audience the
 * other contradicts. */
export function sameProduct(a: FeeRecord, b: FeeRecord): boolean {
  return !(a.product && b.product && plain(a.product) !== plain(b.product));
}

/** Reprints, plain code: one institution's fee printed again in another document (the fee
 * schedule and an account's disclosure, say), with the same type, the same price and the same
 * name, and no product or audience that clashes. For each row, the index of the row it reprints,
 * or null. Two rows of one document are never joined: one schedule can list a fee under two
 * headings, and the reader cannot tell a repeat from two fees there. Same order rule as twinsOf. */
export function reprintsOf<T>(items: T[], view: (t: T) => View): (number | null)[] {
  return grouped(items, view, (v) => reprintKey(v.family, v.record), (first, member, row) =>
    first.sourceDocumentId !== row.sourceDocumentId && sameAudience(member, row) && sameProduct(member, row));
}

/** Rows grouped by key in document order; a row joins the first group of its key that fits every
 * member, else starts its own. The first row of a group is kept, the rest point to it. */
function grouped<T>(items: T[], view: (t: T) => View, keyOf: (v: NonNullable<View>) => string | null,
  fits: (first: FeeRecord, member: FeeRecord, row: FeeRecord) => boolean): (number | null)[] {
  const order = items.map((_, i) => i).sort((i, j) => {
    const a = view(items[i])?.record.sourceDocumentId ?? 0, b = view(items[j])?.record.sourceDocumentId ?? 0;
    return a - b || i - j;
  });
  const groups = new Map<string, number[][]>();
  const out: (number | null)[] = items.map(() => null);
  for (const i of order) {
    const v = view(items[i]);
    const key = v && keyOf(v);
    if (!v || key == null) continue;
    const list = groups.get(key) ?? [];
    const rec = (k: number) => view(items[k])!.record;
    const group = list.find((g) => g.every((k) => fits(rec(g[0]), rec(k), v.record)));
    if (group) { group.push(i); out[i] = group[0]; } else groups.set(key, [...list, [i]]);
  }
  return out;
}
