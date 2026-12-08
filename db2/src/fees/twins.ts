// Twin rows, plain code (Darwin applies it and reports every twin; Knox drops only exact
// reprints). An account has one monthly maintenance fee at one price: when one institution's kept
// fees hold two monthly_maintenance rows that record the same account at the same price, it is
// one fee printed twice (on the account's own page and again in the fee table), not two fees.
// Only a recorded account joins rows; rows with no product are never joined. A group never holds
// two rows that name different audiences. This rule leaves other families alone: one account can
// carry two different overdraft or NSF fees at the same price. Separately, any fee printed again
// in another document of the institution, with the same type, price and name, is one fee
// (reprintsOf). And a fee printed in one document for consumers and again for business, with the
// same type, price, unit, product and name words, is one fee (repeatsOf).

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
  const groups = grouped(items, view, (v) => accountFeeKey(v.family, v.record), sameAudience);
  return pointTo(items, groups, (g) => g[0]);
}

// Filler words that do not say which fee a name is.
const FILLER = new Set(['fee', 'fees', 'charge', 'charges', 'service', 'the', 'and', 'for', 'per', 'each', 'of', 'a', 'an']);

/** The words of a fee name that say which fee it is: letters and digits ("3 x 5" box sizes keep
 * their numbers), filler left out, each once, in any order. */
export function nameWords(name: string): string[] {
  return [...new Set(plain(name).split(' ').filter((w) => (w.length > 1 || /\d/.test(w)) && !FILLER.has(w)))].sort();
}

/** The key two reprints share: the institution, the type, the price and the words of the name.
 * Null when the name has no such word, and for a fee on the deposit account itself (monthly
 * maintenance, minimum balance, dormant, early closure): every account prints its own
 * "Maintenance Fee", often at one price, so only a recorded account can join those (twinsOf). */
export function reprintKey(family: string | undefined, record: FeeRecord): string | null {
  const words = nameWords(record.feeName);
  if (!family || !words.length || (ACCOUNT_FEE_FAMILIES as readonly string[]).includes(family)) return null;
  return [record.institutionId, family, priceKey(record), words.join(' ')].join('|');
}

/** Across documents, a product named on either row must be named the same on both: a perk of one
 * account ("Reward") printed in its own document is not the general fee of the schedule. */
export function sameProduct(a: FeeRecord, b: FeeRecord): boolean {
  return plain(a.product ?? '') === plain(b.product ?? '');
}

/** How well a row stands for its fee: a quote that prints the whole fee name beats one that does
 * not (a fee table's row over a sentence about the fee), then a shorter quote, then document order. */
function standing(r: FeeRecord): [number, number] {
  return [plain(r.quote).includes(plain(r.feeName)) ? 0 : 1, r.quote.length];
}

/** Reprints, plain code: one institution's fee printed again in another document (the fee
 * schedule and an account's disclosure, say), with the same type, the same price and the same
 * name, the same product and no audience that clashes. For each row, the index of the row it
 * reprints, or null. A group never holds two rows of one document: one schedule can list a fee
 * under two headings, and the reader cannot tell a repeat from two fees there. The row kept is
 * the one whose quote prints the fee's own name, then the shorter quote, then document order,
 * so the result does not depend on the order documents finished in. */
export function reprintsOf<T>(items: T[], view: (t: T) => View): (number | null)[] {
  const groups = grouped(items, view, (v) => reprintKey(v.family, v.record), (member, row) =>
    member.sourceDocumentId !== row.sourceDocumentId && sameAudience(member, row) && sameProduct(member, row));
  const rec = (k: number) => view(items[k])!.record;
  return pointTo(items, groups, (g) => [...g].sort((a, b) => {
    const [x, y] = [standing(rec(a)), standing(rec(b))];
    return x[0] - y[0] || x[1] - y[1] || g.indexOf(a) - g.indexOf(b);
  })[0]);
}

// Audience words: "Business NSF Fee" and "Consumer NSF Fee" name one fee for two audiences.
const AUDIENCE_WORDS = new Set(['business', 'consumer', 'personal', 'commercial', 'account', 'accounts']);
// Only a consumer row and a business row join: one schedule can print a fee under two headings
// for one audience, and the reader cannot tell a repeat from two fees there.
const AUDIENCE_PAIR = new Set(['consumer|business', 'business|consumer']);

// Families where "Personal" or "Business" may name the product itself ("Business Checks" are
// another check order, "Commercial Debit Card" another card), so audience words prove nothing.
const PRODUCT_AUDIENCE_FAMILIES = new Set(['counter_check', 'card_replacement']);

/** The words of a name for the repeat rule: every word and letter ("Box Size A" is not "Box Size
 * B"), audience words and filler left out, each once, in any order. */
const repeatWords = (name: string) =>
  [...new Set(plain(name).split(' ').filter((w) => w && !FILLER.has(w) && !AUDIENCE_WORDS.has(w)))].sort();

/** The key two repeats in one document share: the document, the type, the price, the unit, the
 * product, the conditions and the words of the name without audience words, in any order. Null
 * when no word is left; for a price that varies (any two would look alike); for a family where an
 * audience word may name the product; and for a fee on the deposit account itself (monthly
 * maintenance, minimum balance, dormant, early closure): a business account's fee is another
 * account's fee. */
export function repeatKey(family: string | undefined, record: FeeRecord): string | null {
  const words = repeatWords(record.feeName);
  if (!family || !words.length || record.priceKind === 'varies' || PRODUCT_AUDIENCE_FAMILIES.has(family)
    || (ACCOUNT_FEE_FAMILIES as readonly string[]).includes(family)) return null;
  return [record.institutionId, record.sourceDocumentId, family, priceKey(record), record.unit,
    plain(record.product ?? ''), plain(record.conditions ?? ''), words.join(' ')].join('|');
}

/** The name of a row for the tier test: its repeat words, with the document and family. */
const tierKey = (family: string | undefined, r: FeeRecord) =>
  [r.institutionId, r.sourceDocumentId, family, r.audience, repeatWords(r.feeName).join(' ')].join('|');

/** Repeats, plain code: one fee printed in one document once for consumers and once for business,
 * with the same type, price, unit, product and name, the name read without audience words and in
 * any order ("Business NSF Fee" and "Consumer NSF Fee"). A fee for personal and business customers
 * at one price is one fee (audience "both", James 2026-12-07), so the second row is a repeat. Rows
 * of one audience, rows whose names or conditions differ ("Paid" and "Returned"), prices that vary,
 * and a row whose audience prints the same name at another price (its own tiers) stay apart.
 * For each row, the index of the row it repeats, or null; the row kept is the one that prints the
 * fee's own name, then the shorter quote, then the consumer row, so the result does not depend on
 * the order rows came in. */
export function repeatsOf<T>(items: T[], view: (t: T) => View): (number | null)[] {
  // A row whose audience prints the same name at more than one price has its own tiers ("$30 for
  // the 1st-3rd item, $36 after"): it is not the other audience's fee, so it never joins.
  const prices = new Map<string, Set<string>>();
  for (const it of items) {
    const v = view(it);
    if (!v) continue;
    const k = tierKey(v.family, v.record);
    prices.set(k, (prices.get(k) ?? new Set()).add(priceKey(v.record)));
  }
  const tiered = (v: NonNullable<View>) => (prices.get(tierKey(v.family, v.record))?.size ?? 0) > 1;
  const groups = grouped(items, view, (v) => (tiered(v) ? null : repeatKey(v.family, v.record)), (member, row) =>
    AUDIENCE_PAIR.has(`${member.audience}|${row.audience}`));
  const rec = (k: number) => view(items[k])!.record;
  return pointTo(items, groups, (g) => [...g].sort((a, b) => {
    const [x, y] = [standing(rec(a)), standing(rec(b))];
    const audience = Number(rec(a).audience !== 'consumer') - Number(rec(b).audience !== 'consumer');
    return x[0] - y[0] || x[1] - y[1] || audience || g.indexOf(a) - g.indexOf(b);
  })[0]);
}

/** Rows grouped by key in document order; a row joins the first group of its key whose every
 * member it fits, else starts its own. */
function grouped<T>(items: T[], view: (t: T) => View, keyOf: (v: NonNullable<View>) => string | null,
  fits: (member: FeeRecord, row: FeeRecord) => boolean): number[][] {
  const order = items.map((_, i) => i).sort((i, j) => {
    const a = view(items[i])?.record.sourceDocumentId ?? 0, b = view(items[j])?.record.sourceDocumentId ?? 0;
    return a - b || i - j;
  });
  const groups = new Map<string, number[][]>();
  for (const i of order) {
    const v = view(items[i]);
    const key = v && keyOf(v);
    if (!v || key == null) continue;
    const list = groups.get(key) ?? [];
    const group = list.find((g) => g.every((k) => fits(view(items[k])!.record, v.record)));
    if (group) group.push(i); else groups.set(key, [...list, [i]]);
  }
  return [...groups.values()].flat();
}

/** Each row of a group points to the row kept for it; the kept row and rows in no group get null. */
function pointTo<T>(items: T[], groups: number[][], keep: (g: number[]) => number): (number | null)[] {
  const out: (number | null)[] = items.map(() => null);
  for (const g of groups) {
    const k = keep(g);
    for (const i of g) if (i !== k) out[i] = k;
  }
  return out;
}
