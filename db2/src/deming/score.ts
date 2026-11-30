// Deming's scorer: plain code, no model. It compares the fees a reader produced with the
// sealed answer key and reports precision and recall. It is the only scorer in DB2.
// Rules are written out in docs/scoring.md. Change them there and here together.

import { bestPairs, type Edge } from './assign.ts';

export type PriceKind = 'flat' | 'rate' | 'range' | 'free' | 'varies';

export interface FeeLine {
  institutionId: number;
  feeName: string;
  quote: string;
  priceKind: PriceKind;
  amountUsd?: number | null;
  amountMaxUsd?: number | null;
  ratePct?: number | null;
  unit?: string | null;
  product?: string | null;
  audience?: string | null;
  family?: string | null; // the fee's family; a key line copied from DB1 names its family in feeName
}

export interface Counts {
  keyLines: number;      // key lines that are scored (priced lines; 'varies' is left out)
  readerFees: number;    // every fee the reader produced, 'varies' included
  matched: number;       // one reader fee paired with one key line
  wrongPrice: number;    // same fee found, different price (counts against precision and recall)
  extra: number;         // reader fees with no key line at all (duplicates land here)
  missed: number;        // key lines no reader fee matched
  audienceMixUps: number; // matched pairs where one says consumer and the other business
  unitMismatches: number; // matched pairs with different units
}

export interface Score extends Counts {
  precision: number | null; // matched / readerFees
  recall: number | null;    // matched / keyLines
  precisionInterval: [number, number] | null; // 95% Wilson interval
  recallInterval: [number, number] | null;
}

export interface ScoreReport {
  total: Score;
  byInstitution: Map<number, Score>;
}

export const SAME_FEE = 0.6; // share of words two fee descriptions must have in common

const cents = (n: number | null | undefined) => (n == null ? null : Math.round(n * 100));

// Words that say nothing about which fee it is.
const FILLER = new Set(['a', 'an', 'and', 'the', 'of', 'for', 'per', 'each', 'fee', 'fees', 'charge', 'charges', 'or', 'to', 'on', 'in']);

/** A text's words in one form: lower case, amounts and percentages left out, a footnote number
 * stuck to the end of a word dropped ("Fee6" is "fee"), a plural read as its singular ("Items"). */
function tokens(text: string): string[] {
  const all = text.toLowerCase().replace(/[$][\d,.]+|\d+(\.\d+)?%/g, ' ').match(/[a-z0-9]+/g) ?? [];
  return all
    .map((w) => w.replace(/^([a-z]{2,})\d+$/, '$1'))
    .map((w) => (w.length > 3 && /[^siu]s$/.test(w) ? w.slice(0, -1) : w)); // not "business", "continuous"
}

export function words(text: string): Set<string> {
  const all = tokens(text);
  const kept = all.filter((w) => !FILLER.has(w));
  return new Set(kept.length ? kept : all);
}

/** How much two descriptions share, 0 to 1: twice the shared words over the words in both.
 * A short name inside a much longer one scores low, so "NSF" does not pass for "Safe deposit box NSF". */
export function overlap(a: string, b: string): number {
  const x = words(a), y = words(b);
  if (x.size === 0 || y.size === 0) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return (2 * shared) / (x.size + y.size);
}

const productsDiffer = (a: FeeLine, b: FeeLine) =>
  Boolean(a.product && b.product && overlap(a.product, b.product) === 0);

/** How alike two lines are as descriptions of one fee: the better of name and quote overlap. */
export function sameFee(a: FeeLine, b: FeeLine): number {
  const product = productsDiffer(a, b) ? 0.5 : 1;
  return Math.max(overlap(a.feeName, b.feeName), overlap(a.quote, b.quote)) * product;
}

/** DB1's fee names, as a key line copied from DB1 carries them in feeName, grouped into the
 * reader's families. A name that is not here has no known family. */
export const FAMILY_OF: Readonly<Record<string, string>> = {
  overdraft: 'overdraft', 'continuous od': 'overdraft', 'od protection transfer': 'overdraft',
  nsf: 'nsf', 'monthly maintenance': 'monthly_maintenance', 'minimum balance': 'monthly_maintenance',
};
const familyName = (f: string) => FAMILY_OF[f.toLowerCase().replace(/_/g, ' ').trim()] ?? null;

/** A line's fee family, or null when it is not known. A line's `family` field wins; a key line
 * without one has its family as its name (DB1's fee names). A reader's free-text name never does. */
export function familyOf(l: FeeLine, isKey: boolean): string | null {
  if (l.family) return familyName(l.family);
  return isKey ? familyName(l.feeName) : null;
}

/** The period a unit charges over, or null when not stated. A deposit account's statement cycle
 * is its month, so the two are one period. */
const period = (u: string | null | undefined) =>
  (!u || u === 'other' ? null : u === 'per_statement' ? 'per_month' : u);

/** True when both lines state a unit and the units differ (per item against per day, say). */
export function unitsClash(a: FeeLine, b: FeeLine): boolean {
  const x = period(a.unit), y = period(b.unit);
  return x != null && y != null && x !== y;
}

/** The words that name the fee: its name up to the first note (a bracket, colon, comma, bar or
 * spaced dash), filler left out. Empty when the name holds nothing but filler. */
export function nameWords(feeName: string): Set<string> {
  const head = feeName.split(/[(:,|]|\s[-–—]\s/)[0];
  return new Set(tokens(head).filter((w) => !FILLER.has(w)));
}

/** True when every word that names line a's fee appears in line b's quote. */
export function namedIn(a: FeeLine, b: FeeLine): boolean {
  const name = nameWords(a.feeName);
  if (name.size === 0) return false;
  const quote = new Set(tokens(b.quote));
  return [...name].every((w) => quote.has(w));
}

export function samePrice(a: FeeLine, b: FeeLine): boolean {
  if (a.priceKind !== b.priceKind) return false;
  switch (a.priceKind) {
    case 'free': return true;
    case 'flat': return cents(a.amountUsd) === cents(b.amountUsd) && cents(a.ratePct) === cents(b.ratePct);
    case 'range': return cents(a.amountUsd) === cents(b.amountUsd) && cents(a.amountMaxUsd) === cents(b.amountMaxUsd);
    case 'rate': return cents(a.ratePct) === cents(b.ratePct) && cents(a.amountUsd) === cents(b.amountUsd);
    case 'varies': return true;
  }
}

/** Whether a key line and a reader fee may be paired, and how alike they are. Different families
 * or different units never pair. At the same price, either the descriptions are alike (SAME_FEE)
 * or one line's fee name sits in the other's quote, with both families known and equal and the
 * products not different. At a different price, only alike descriptions pair (a wrong price). */
export function mayPair(k: FeeLine, r: FeeLine): { like: number; price: boolean } | null {
  const kf = familyOf(k, true), rf = familyOf(r, false);
  if ((kf && rf && kf !== rf) || unitsClash(k, r)) return null;
  const like = sameFee(k, r), price = samePrice(k, r);
  if (like >= SAME_FEE) return { like, price };
  // A key line whose name is its family (DB1's names) has no printed fee name to look for.
  const keyNamed = Boolean(k.family) && namedIn(k, r);
  const named = price && kf != null && kf === rf && !productsDiffer(k, r) && (namedIn(r, k) || keyNamed);
  return named ? { like, price } : null;
}

function wilson(hits: number, n: number): [number, number] | null {
  if (n === 0) return null;
  const z = 1.96, p = hits / n, d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}

function finish(c: Counts): Score {
  return {
    ...c,
    precision: c.readerFees ? c.matched / c.readerFees : null,
    recall: c.keyLines ? c.matched / c.keyLines : null,
    precisionInterval: wilson(c.matched, c.readerFees),
    recallInterval: wilson(c.matched, c.keyLines),
  };
}

const empty = (): Counts => ({
  keyLines: 0, readerFees: 0, matched: 0, wrongPrice: 0, extra: 0, missed: 0, audienceMixUps: 0, unitMismatches: 0,
});

// A same-price pair outweighs any number of different-price pairs, which outweigh any total of
// likeness (each at most 1). So the pairing makes the most matches first, then the most
// wrong-price pairs, then the most alike pairs.
const SAME_PRICE_WEIGHT = 1_000_000;
const OTHER_PRICE_WEIGHT = 1_000;

function scoreInstitution(key: FeeLine[], reader: FeeLine[]): Counts {
  const c = empty();
  const scoredKey = key.filter((k) => k.priceKind !== 'varies');
  c.keyLines = scoredKey.length;
  c.readerFees = reader.length;

  const edges: Edge[] = [];
  scoredKey.forEach((k, row) => reader.forEach((r, col) => {
    const pair = mayPair(k, r);
    if (pair) edges.push({ row, col, weight: (pair.price ? SAME_PRICE_WEIGHT : OTHER_PRICE_WEIGHT) + pair.like });
  }));

  for (const p of bestPairs(scoredKey.length, reader.length, edges)) {
    const k = scoredKey[p.row], r = reader[p.col];
    if (!samePrice(k, r)) { c.wrongPrice++; continue; }
    c.matched++;
    const sides = new Set([k.audience, r.audience]);
    if (sides.has('consumer') && sides.has('business')) c.audienceMixUps++;
    if ((k.unit ?? 'other') !== (r.unit ?? 'other')) c.unitMismatches++;
  }
  c.missed = c.keyLines - c.matched - c.wrongPrice;
  c.extra = c.readerFees - c.matched - c.wrongPrice;
  return c;
}

/** Score a reader's fees against the key. Institutions come from the key: a reader fee for an
 * institution outside the key is ignored, and a key institution with no reader fees scores zero recall. */
export function score(key: FeeLine[], reader: FeeLine[]): ScoreReport {
  const ids = [...new Set(key.map((k) => k.institutionId))].sort((a, b) => a - b);
  const total = empty();
  const byInstitution = new Map<number, Score>();
  for (const id of ids) {
    const c = scoreInstitution(key.filter((k) => k.institutionId === id), reader.filter((r) => r.institutionId === id));
    byInstitution.set(id, finish(c));
    for (const f of Object.keys(total) as (keyof Counts)[]) total[f] += c[f];
  }
  return { total: finish(total), byInstitution };
}
