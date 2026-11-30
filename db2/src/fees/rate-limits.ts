// Is a dollar figure in a rate fee's quote that rate's minimum or maximum charge? Plain code, part
// of the quote check (docs/fee-record.md). Strict on purpose: a limit missed is only a condition
// left in words, while a threshold read as a limit is a wrong price. A figure is a limit only when
//  - the percent nearest to it is the fee's own percent, with no other percent between them and no
//    dollar figure between them but the fee's other limit, a few words apart at most;
//  - its limit word sits right next to it ("$3 minimum", "minimum $3", "min. $3", "minimum charge
//    of $3", "capped at $25"), with nothing after the figure but the end of the clause, "charge" or
//    "fee" ("minimum $100 balance", "maximum of $2,500 per day" are thresholds);
//  - or a formula sets it against that percent ("greater of 2% or $15", "$5 or 1%, whichever is
//    greater").

import type { Figure } from './quote-check.ts';

export type LimitSide = 'minimum' | 'maximum';

export const LIMIT_FORMS: Record<LimitSide, string> = {
  minimum: 'a minimum must sit next to its figure in the clause of the fee\'s own percent ("1.5%, $3 minimum", "1.5% minimum $3", "minimum charge of $3") or be a formula ("greater of 2% or $15", "$5 or 1%, whichever is greater"), with nothing after the figure but the end of the clause, "charge" or "fee"; "minimum $100 balance", "greater than $100" or "at least $1,000" is a threshold, not a minimum',
  maximum: 'a maximum must sit next to its figure in the clause of the fee\'s own percent ("1.5%, $25 maximum", "1.5% max $25", "capped at $25") or be a formula ("lesser of 3% or $10", "$10 or 3%, whichever is less"), with nothing after the figure but the end of the clause, "charge" or "fee"; "maximum of $2,500 per day" or "up to $500" is a threshold, not a maximum',
};

const SIDE_WORDS: Record<LimitSide, string[]> = { minimum: ['minimum', 'min'], maximum: ['maximum', 'max', 'cap', 'capped'] };
const FORMULA_OF: Record<LimitSide, string[]> = { minimum: ['greater', 'greatest', 'higher'], maximum: ['lesser', 'least', 'lower', 'smaller'] };
const WHICHEVER: Record<LimitSide, string[]> = { minimum: ['greater', 'higher', 'more'], maximum: ['less', 'lesser', 'lower', 'smaller'] };
const FILLER = ['charge', 'fee', 'of', 'at'];   // "minimum charge of $3", "capped at $25"
const TAIL = ['charge', 'fee'];                 // "$3 minimum charge"
const LEAD = ['with', 'and'];                   // "5% with $3.00 minimum"
const MAX_WORDS_APART = 6;                      // words between the percent and its limit

type Tok = { t: 'p' | 'm'; v: number } | { t: 'w' | 'x'; s: string };
const cents = (n: number) => Math.round(n * 100);

/** The quote as tokens: percents, dollar figures (in cents), words and punctuation. */
function tokenize(text: string, figures: Figure[]): Tok[] {
  const out: Tok[] = [];
  const words = (s: string) => {
    for (const m of s.toLowerCase().matchAll(/[a-z]+|[,;:()|.[\]]/g)) out.push(/[a-z]/.test(m[0]) ? { t: 'w', s: m[0] } : { t: 'x', s: m[0] });
  };
  let from = 0;
  for (const f of figures) {
    words(text.slice(from, f.start));
    out.push(f.kind === 'percent' ? { t: 'p', v: f.value } : { t: 'm', v: cents(f.value) });
    from = f.end;
  }
  words(text.slice(from));
  return out;
}

const isWord = (k: Tok | undefined, list: string[]) => k?.t === 'w' && list.includes(k.s);
const isBreak = (k: Tok | undefined) => k === undefined || k.t === 'x';

/** The index of the percent nearest to token i (the earlier one on a tie), or -1. */
function nearestPercent(toks: Tok[], i: number): number {
  for (let d = 1; d < toks.length; d++) {
    if (toks[i - d]?.t === 'p') return i - d;
    if (toks[i + d]?.t === 'p') return i + d;
  }
  return -1;
}

/** True when the dollar figure `usd` is printed as this side's limit of the rate `ratePct`. */
export function isLimit(scanned: { text: string; figures: Figure[] }, usd: number, side: LimitSide,
  ratePct: number | null, otherLimitUsd: number | null | undefined): boolean {
  if (ratePct == null) return false;
  const toks = tokenize(scanned.text, scanned.figures);
  const other: LimitSide = side === 'minimum' ? 'maximum' : 'minimum';
  const isOtherLimit = (k: Tok | undefined) => k?.t === 'm' && otherLimitUsd != null && k.v === cents(otherLimitUsd);
  // Is the quote written "word figure" or "figure word"? Its first limit word decides.
  const firstWord = toks.findIndex((k) => isWord(k, [...SIDE_WORDS.minimum, ...SIDE_WORDS.maximum]));
  const wordAfterFigure = firstWord > 0 && toks[firstWord - 1].t === 'm';

  // After the figure (word first) or after the word (figure first): the clause ends, or "charge"
  // or "fee" ends it, or the other limit follows.
  const endsClean = (j: number) => isBreak(toks[j]) || (isWord(toks[j], TAIL) && isBreak(toks[j + 1]))
    || isWord(toks[j], SIDE_WORDS[other]) || isOtherLimit(toks[j]);
  const opensClean = (j: number) => isBreak(toks[j]) || toks[j]?.t === 'p' || isWord(toks[j], LEAD)
    || isOtherLimit(toks[j]) || isWord(toks[j], SIDE_WORDS[other]);

  const nextTo = (i: number): boolean => {
    if (wordAfterFigure) return isWord(toks[i + 1], SIDE_WORDS[side]) && endsClean(i + 2) && opensClean(i - 1);
    let j = i - 1;
    if (toks[j]?.t === 'x' && toks[j].s === '.') j--; // "Min. $3"
    for (let n = 0; n < 3 && isWord(toks[j], FILLER); n++) j--;
    return isWord(toks[j], SIDE_WORDS[side]) && endsClean(i + 1) && opensClean(j - 1);
  };
  const inFormula = (i: number, p: number): boolean => {
    const [a, b] = p < i ? [p, i] : [i, p];
    if (b - a !== 2 || !isWord(toks[a + 1], ['or'])) return false;
    if (isWord(toks[a - 1], ['of']) && isWord(toks[a - 2], FORMULA_OF[side])) return true; // greater of 2% or $15
    let j = b + 1;
    for (let n = 0; n < 4 && toks[j]?.t === 'w' && !isWord(toks[j], ['whichever', 'which']); n++) j++;
    if (toks[j]?.t === 'x' && [',', '(', '-'].includes(toks[j].s)) j++; // ", whichever", "(whichever"
    if (isWord(toks[j], ['which']) && isWord(toks[j + 1], ['ever'])) j++;
    return isWord(toks[j], ['whichever', 'ever']) && isWord(toks[j + 1], ['is']) && isWord(toks[j + 2], WHICHEVER[side]);
  };
  // The fee's own percent is the one nearest the figure, with only words, punctuation and the
  // other limit between them, and no more than a few words.
  const ownPercent = (i: number): number => {
    const p = nearestPercent(toks, i);
    if (p < 0 || cents((toks[p] as { v: number }).v) !== cents(ratePct)) return -1;
    const between = toks.slice(Math.min(p, i) + 1, Math.max(p, i));
    if (between.some((k) => k.t === 'p' || (k.t === 'm' && !isOtherLimit(k)))) return -1;
    return between.filter((k) => k.t === 'w').length <= MAX_WORDS_APART ? p : -1;
  };

  return toks.some((k, i) => {
    if (k.t !== 'm' || k.v !== cents(usd)) return false;
    const p = ownPercent(i);
    return p >= 0 && (nextTo(i) || inFormula(i, p));
  });
}
