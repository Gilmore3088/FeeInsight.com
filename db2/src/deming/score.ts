// Deming's scorer: plain code, no model. It compares the fees a reader produced with the
// sealed answer key and reports precision and recall. It is the only scorer in DB2.
// Rules are written out in docs/scoring.md. Change them there and here together.

import { isFamily, type Family } from '../fees/families.ts';
import { familyOfKeyName, KEY_NAMES_BY_FAMILY } from './narrow.ts';
import { innerQuote } from './same-line.ts';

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
  againstUnscored: number; // reader fees judged against a key line with no scorable price: left out of precision
  matched: number;       // one reader fee paired with one key line
  wrongPrice: number;    // same fee found, different price (counts against precision and recall)
  extra: number;         // reader fees with no key line at all, scored or unscored (duplicates land here)
  missed: number;        // key lines no reader fee matched
  audienceMixUps: number; // matched pairs where one says consumer and the other business
  unitMismatches: number; // matched pairs with different units
}

export interface Score extends Counts {
  precision: number | null; // matched / (readerFees - againstUnscored)
  recall: number | null;    // matched / keyLines
  precisionInterval: [number, number] | null; // 95% Wilson interval
  precisionWorstCase: number | null; // matched / readerFees: every fee left out counted as an error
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
 * stuck to the end of a word dropped ("Fee6" is "fee"), two words glued by text extraction split
 * ("KeyMarket" is "key market"; "eChecking" stays one), a plural read as its singular ("Items"). */
function tokens(text: string): string[] {
  const all = text.replace(/([a-z]{2,})(?=[A-Z][a-z])/g, '$1 ').toLowerCase().replace(/[$][\d,.]+|\d+(\.\d+)?%/g, ' ').match(/[a-z0-9]+/g) ?? [];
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

/** How alike two lines are as descriptions of one fee: the better of name and quote overlap. A
 * name that is only a family label ("nsf", "monthly maintenance") is not a printed name, so names
 * are compared only when neither is one; otherwise "NSF Fee" would be alike every NSF key line. */
export function sameFee(a: FeeLine, b: FeeLine): number {
  const product = productsDiffer(a, b) ? 0.5 : 1;
  const names = isLabel(a.feeName) || isLabel(b.feeName) ? 0 : overlap(a.feeName, b.feeName);
  return Math.max(names, overlap(a.quote, b.quote)) * product;
}

/** True when a name is only a family label: a family id or one of DB1's key names for it. */
export const isLabel = (name: string) => familyName(name) != null;

/** The family a name or family field stands for, or null: a family id ("od_transfer") or one of
 * DB1's key names for it ("od protection transfer"), from the shared list (`src/fees/families.ts`,
 * `KEY_NAMES_BY_FAMILY` in `narrow.ts`). */
export function familyName(f: string): Family | null {
  const n = f.toLowerCase().trim();
  const id = n.replace(/\s+/g, '_');
  return isFamily(id) ? id : familyOfKeyName(n);
}

/** A line's fee family, or null when it is not known. A line's `family` field wins; a key line
 * without one has its family as its name (DB1's fee names). A reader's free-text name never does. */
export function familyOf(l: FeeLine, isKey: boolean): Family | null {
  if (l.family) return familyName(l.family);
  return isKey ? familyName(l.feeName) : null;
}

/** The period a unit charges over, or null when not stated. A deposit account's statement cycle
 * is its month, so the two are one period. */
const period = (u: string | null | undefined) =>
  (!u || u === 'other' ? null : u === 'per_statement' ? 'per_month' : u);

/** Families whose fee happens once to an account (closing it early, closing or moving an IRA,
 * going dormant or being turned over to the state). For them "each time" and "once" name the same
 * charge, and documents and readers word it either way (docs/fee-record.md, src/fees/units.ts). */
const ONCE_TO_AN_ACCOUNT: ReadonlySet<Family> = new Set<Family>(['early_closure', 'ira', 'dormant']);
const EVENT_UNITS = new Set(['per_item', 'one_time']);
const sameWords = (a: string, b: string) =>
  a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();

/** True when both lines state a unit and the units differ (per item against per day, say). A unit
 * difference is only a reading of one printed fee, not two fees, when both lines quote the same
 * words (`sameWords`) and either both are free (no charge is no charge in any period) or the
 * pair's agreed family (`family`: the key's family, when the reader's is the same) is charged once
 * to an account and the units are per item and one time. Any other difference clashes. */
export function unitsClash(a: FeeLine, b: FeeLine, family: Family | null = null): boolean {
  const x = period(a.unit), y = period(b.unit);
  if (x == null || y == null || x === y) return false;
  if (!sameWords(a.quote, b.quote)) return true;
  if (a.priceKind === 'free' && b.priceKind === 'free') return false;
  return !(family && ONCE_TO_AN_ACCOUNT.has(family) && EVENT_UNITS.has(x) && EVENT_UNITS.has(y));
}

/** The words that name the fee: its name up to the first note (a bracket, colon, comma, bar or
 * spaced dash), filler left out. Empty when the name holds nothing but filler. */
export function nameWords(feeName: string): Set<string> {
  const head = feeName.split(/[(:,|]|\s[-–—]\s/)[0];
  return new Set(tokens(head).filter((w) => !FILLER.has(w)));
}

/** True when every word that names line a's fee appears in line b's quote. A name that is only a
 * family label ("nsf", "monthly maintenance": a DB1 key name, or a DB1 live fee's name made from
 * its fee key) is not a printed name and proves nothing, so it never passes. */
export function namedIn(a: FeeLine, b: FeeLine): boolean {
  const name = nameWords(a.feeName);
  if (name.size === 0 || isLabel(a.feeName)) return false;
  const quote = new Set(tokens(b.quote));
  return [...name].every((w) => quote.has(w));
}

/** The words that say only which family a fee is in: the family id's words and DB1's key names for
 * it ("overdraft", "continuous", "od" for overdraft). They do not tell two fees of a family apart. */
export function familyWords(f: Family): Set<string> {
  return new Set([f.replace(/_/g, ' '), ...KEY_NAMES_BY_FAMILY[f]].flatMap((n) => tokens(n)));
}

// The fee-name test needs a name that singles the fee out: at least this many words beyond filler
// and the family's own words ("Return Item", "Overdraft Privilege"), or a quote overlap of at least
// NAME_MIN_LIKE behind a shorter name ("low balance" against "A low balance fee of $6.95 ...").
export const NAME_MIN_WORDS = 2;
export const NAME_MIN_LIKE = 0.4;

/** True when line a's printed name sits in line b's quote and singles the fee out (see above). */
function namePasses(a: FeeLine, b: FeeLine, family: Family, like: number): boolean {
  if (!namedIn(a, b)) return false;
  const own = familyWords(family);
  const specific = [...nameWords(a.feeName)].filter((w) => !own.has(w));
  return specific.length >= NAME_MIN_WORDS || like >= NAME_MIN_LIKE;
}

/** True when a reader fee's name holds nothing but its family's words and filler ("NSF Fee",
 * "Maintenance Fee", "Overdraft"): such a name never singles one fee of the family out. */
export function genericName(r: FeeLine, family: Family): boolean {
  const name = nameWords(r.feeName), own = familyWords(family);
  return name.size > 0 && [...name].every((w) => own.has(w));
}

/** True when the reader fee and the key line are the same printed line: one quote sits inside the
 * other from the start of a cell (`same-line.ts`), and the quote that sits inside holds every word
 * of the reader's fee name, so it is the part of the line that names the fee, not just its price. A
 * quote that is only a family label ("nsf": a DB1 live fee with no name, named from its fee key)
 * was never printed and proves nothing. */
export function quotedSameLine(r: FeeLine, k: FeeLine, acrossColumns = false): boolean {
  if (isLabel(r.quote) || isLabel(k.quote)) return false;
  const name = nameWords(r.feeName);
  const inner = name.size ? innerQuote(r.quote, k.quote, acrossColumns) : null;
  if (inner == null) return false;
  const said = new Set(tokens(inner));
  return [...name].every((w) => said.has(w));
}

/** Same-line-2: a reader name that is a fragment of a printed row ("4x2", "Overnight") pairs on the
 * same printed line when it says which fee it is: a generic name (family words only) on a line
 * starting at a cell, or a name whose every word beyond the family's own is in the key line's
 * name, which may also start right after another column's price. A fragment of a different fee at
 * the same price ("Returned" beside "Paid", "Outgoing" beside "Incoming", "5x5" beside "3x5",
 * "Business" beside "Consumer") holds a word the key's name lacks, so it never pairs. */
function sameLineFragment(r: FeeLine, k: FeeLine, family: Family): boolean {
  if (genericName(r, family)) return quotedSameLine(r, k);
  const own = familyWords(family), keyName = nameWords(k.feeName);
  const telling = [...nameWords(r.feeName)].filter((w) => !own.has(w));
  return telling.length > 0 && telling.every((w) => keyName.has(w)) && quotedSameLine(r, k, true);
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

/** Whether a key line and a reader fee may be paired, and how alike they are. Two known families
 * or two stated units that differ never pair. At the same price, either the descriptions are alike
 * (SAME_FEE) or one line's printed fee name sits in the other's quote and singles the fee out, or
 * the quotes are the same printed line (`sameLineFragment`, `named`), with both families
 * known and equal and the products not different. At a different price, only alike descriptions
 * pair (a wrong price). Null when nothing ties them. */
export type Judgement = { like: number; price: boolean; named: boolean } | null;

export function judgePair(k: FeeLine, r: FeeLine): Judgement {
  const kf = familyOf(k, true), rf = familyOf(r, false);
  if ((kf && rf && kf !== rf) || unitsClash(k, r, kf === rf ? kf : null)) return null;
  const like = sameFee(k, r), price = samePrice(k, r);
  const named = price && kf != null && kf === rf && !productsDiffer(k, r)
    && (namePasses(r, k, kf, like) || namePasses(k, r, kf, like) || sameLineFragment(r, k, kf));
  return like >= SAME_FEE || named ? { like, price, named } : null;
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
    precision: c.readerFees - c.againstUnscored ? c.matched / (c.readerFees - c.againstUnscored) : null,
    recall: c.keyLines ? c.matched / c.keyLines : null,
    precisionInterval: wilson(c.matched, c.readerFees - c.againstUnscored),
    precisionWorstCase: c.readerFees ? c.matched / c.readerFees : null,
    recallInterval: wilson(c.matched, c.keyLines),
  };
}

const empty = (): Counts => ({
  keyLines: 0, readerFees: 0, againstUnscored: 0, matched: 0, wrongPrice: 0, extra: 0, missed: 0, audienceMixUps: 0, unitMismatches: 0,
});

/** The pairs the rule makes for one institution: indexes into `key` (scored lines only, no
 * 'varies') and `reader`. Same-price pairs first, then wrong-price pairs; within each, the most
 * alike first, ties in key then reader order. Each line pairs once. This never trades a close pair
 * for two looser ones to raise the count. Exported so a person can see which line each fee took. */
export function pairUp(scoredKey: FeeLine[], reader: FeeLine[]): { k: number; r: number }[] {
  const candidates: { k: number; r: number; like: number; price: boolean }[] = [];
  scoredKey.forEach((k, ki) => reader.forEach((r, ri) => {
    const j = judgePair(k, r);
    if (j) candidates.push({ k: ki, r: ri, like: j.like, price: j.price });
  }));
  candidates.sort((a, b) => Number(b.price) - Number(a.price) || b.like - a.like || a.k - b.k || a.r - b.r);
  const keyUsed = new Set<number>(), readerUsed = new Set<number>();
  const chosen: { k: number; r: number }[] = [];
  for (const c of candidates) {
    if (keyUsed.has(c.k) || readerUsed.has(c.r)) continue;
    keyUsed.add(c.k); readerUsed.add(c.r);
    chosen.push({ k: c.k, r: c.r });
  }
  return chosen;
}

/** The percentages printed in a quote, as numbers (".2%" is 0.2, "1.00%" is 1). */
export function printedPercents(quote: string): number[] {
  return [...quote.matchAll(/(\d+(?:\.\d+)?|\.\d+)\s*%/g)].map((m) => Number(m[1]));
}

/** True when the key could not have scored this reader fee's kind of price: the reader also says
 * the price varies, or it is a percent fee whose percentage is printed in the key line's own quote
 * (the DB1 key records every percent fee as varies). A flat, free or range price facing a varies
 * key line is an answer the key cannot confirm, so it stays an extra. */
export function keyCannotScore(k: FeeLine, r: FeeLine): boolean {
  if (r.priceKind === 'varies') return true;
  return r.priceKind === 'rate' && r.ratePct != null
    && printedPercents(k.quote).some((p) => cents(p) === cents(r.ratePct));
}

/** Whether a reader fee is the same printed line as a key line with no scorable price ('varies'),
 * and its own price is one the key cannot score (`keyCannotScore`): same family (both known), no
 * clash of stated unit or product, and the quotes are the same line (`quotedSameLine`) or the
 * fee-name test passes. */
export function judgeUnscored(k: FeeLine, r: FeeLine): number | null {
  const kf = familyOf(k, true), rf = familyOf(r, false);
  if (kf == null || kf !== rf || unitsClash(k, r, kf) || productsDiffer(k, r) || !keyCannotScore(k, r)) return null;
  const like = sameFee(k, r);
  return quotedSameLine(r, k) || namePasses(r, k, kf, like) || namePasses(k, r, kf, like) ? like : null;
}

/** Every judgement for one institution, so a person can see which line each fee took. `pairs` are
 * pairs with scored key lines (`pairUp`). `unscored` are reader fees left over from those pairs
 * that are the same printed line as a key line with no scorable price: neither a match nor an
 * extra, left out of precision. One to one, the most alike first, ties in key then reader order. */
export function judgeInstitution(key: FeeLine[], reader: FeeLine[]): {
  scoredKey: FeeLine[]; pairs: { k: number; r: number }[]; unscoredKey: FeeLine[]; unscored: { k: number; r: number }[];
} {
  const scoredKey = key.filter((k) => k.priceKind !== 'varies');
  const unscoredKey = key.filter((k) => k.priceKind === 'varies');
  const pairs = pairUp(scoredKey, reader);
  const taken = new Set(pairs.map((p) => p.r));
  const candidates: { k: number; r: number; like: number }[] = [];
  unscoredKey.forEach((k, ki) => reader.forEach((r, ri) => {
    if (taken.has(ri)) return;
    const like = judgeUnscored(k, r);
    if (like != null) candidates.push({ k: ki, r: ri, like });
  }));
  candidates.sort((a, b) => b.like - a.like || a.k - b.k || a.r - b.r);
  const keyUsed = new Set<number>();
  const unscored: { k: number; r: number }[] = [];
  for (const c of candidates) {
    if (keyUsed.has(c.k) || taken.has(c.r)) continue;
    keyUsed.add(c.k); taken.add(c.r);
    unscored.push({ k: c.k, r: c.r });
  }
  return { scoredKey, pairs, unscoredKey, unscored };
}

function scoreInstitution(key: FeeLine[], reader: FeeLine[]): Counts {
  const c = empty();
  const { scoredKey, pairs, unscored } = judgeInstitution(key, reader);
  c.keyLines = scoredKey.length;
  c.readerFees = reader.length;
  c.againstUnscored = unscored.length;
  for (const p of pairs) {
    const k = scoredKey[p.k], r = reader[p.r];
    if (!samePrice(k, r)) { c.wrongPrice++; continue; }
    c.matched++;
    const sides = new Set([k.audience, r.audience]);
    if (sides.has('consumer') && sides.has('business')) c.audienceMixUps++;
    if ((k.unit ?? 'other') !== (r.unit ?? 'other')) c.unitMismatches++;
  }
  c.missed = c.keyLines - c.matched - c.wrongPrice;
  c.extra = c.readerFees - c.againstUnscored - c.matched - c.wrongPrice;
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
