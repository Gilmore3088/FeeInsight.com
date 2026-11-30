// Is a dollar figure in a rate fee's quote that rate's minimum or maximum charge? Plain code, part
// of the quote check (docs/fee-record.md). Strict on purpose: a limit missed is only a condition
// left in words, while a threshold read as a limit is a wrong price. A figure is a limit only when
//  - it is bound to the fee's own percent: the first percent before it, or, when no percent comes
//    before it in its statement, the first one after it. A semicolon, bar, colon, line break or
//    full stop ends a statement, unless the limit starts right after it ("1.5%; Min. $3"). Between
//    the two there is no other dollar figure but the fee's other limit; and when a comma or bracket
//    sits between them, every word between is a limit word, "charge", "fee", "of", "at", "with"
//    or "and" (otherwise at most a few words);
//  - its limit word sits right next to it ("$3 minimum", "minimum $3", "min. $3", "minimum charge
//    of $3", "capped at $25"), with nothing after the figure but the end of the clause, "charge" or
//    "fee" ("minimum $100 balance", "maximum of $2,500 per day" are thresholds);
//  - or a formula sets it against that percent ("greater of 2% or $15", "$5 or 1%, whichever is
//    greater").

import type { Figure } from './quote-check.ts';

export type LimitSide = 'minimum' | 'maximum';

export const LIMIT_FORMS: Record<LimitSide, string> = {
  minimum: 'a minimum must sit next to its figure in the statement of the fee\'s own percent ("1.5%, $3 minimum", "1.5% minimum $3", "minimum charge of $3") or be a formula ("greater of 2% or $15", "$5 or 1%, whichever is greater"), with nothing after the figure but the end of the clause, "charge" or "fee"; "minimum $100 balance", "greater than $100" or "at least $1,000" is a threshold, not a minimum',
  maximum: 'a maximum must sit next to its figure in the statement of the fee\'s own percent ("1.5%, $25 maximum", "1.5% max $25", "capped at $25") or be a formula ("lesser of 3% or $10", "$10 or 3%, whichever is less"), with nothing after the figure but the end of the clause, "charge" or "fee"; "maximum of $2,500 per day" or "up to $500" is a threshold, not a maximum',
};

const SIDE_WORDS: Record<LimitSide, string[]> = { minimum: ['minimum', 'min'], maximum: ['maximum', 'max', 'cap', 'capped'] };
const LIMIT_WORDS = [...SIDE_WORDS.minimum, ...SIDE_WORDS.maximum];
const FORMULA_OF: Record<LimitSide, string[]> = { minimum: ['greater', 'greatest', 'higher'], maximum: ['lesser', 'least', 'lower', 'smaller'] };
const WHICHEVER: Record<LimitSide, string[]> = { minimum: ['greater', 'higher', 'more'], maximum: ['less', 'lesser', 'lower', 'smaller'] };
const FILLER = ['charge', 'fee', 'of', 'at'];   // "minimum charge of $3", "capped at $25"
const TAIL = ['charge', 'fee'];                 // "$3 minimum charge"
const LEAD = ['with', 'and'];                   // "5% with $3.00 minimum"
const ACROSS_PUNCTUATION = [...LIMIT_WORDS, ...FILLER, ...LEAD];
const STATEMENT_ENDS = [';', '|', ':', '.', '\n'];
const MAX_WORDS_APART = 6;                      // words between the percent and its limit, no punctuation

type Tok = { t: 'p' | 'm'; v: number } | { t: 'w' | 'x'; s: string };
const cents = (n: number) => Math.round(n * 100);

/** The quote as tokens: percents, dollar figures (in cents), words and punctuation, with a "\n"
 * token between lines. Each line is scanned on its own, so a line break is never lost. */
function tokenize(lines: { text: string; figures: Figure[] }[]): Tok[] {
  const out: Tok[] = [];
  const words = (s: string) => {
    for (const m of s.toLowerCase().matchAll(/[a-z]+|[,;:()|.[\]]/g)) out.push(/[a-z]/.test(m[0]) ? { t: 'w', s: m[0] } : { t: 'x', s: m[0] });
  };
  lines.forEach((line, n) => {
    if (n > 0) out.push({ t: 'x', s: '\n' });
    let from = 0;
    for (const f of line.figures) {
      words(line.text.slice(from, f.start));
      out.push(f.kind === 'percent' ? { t: 'p', v: f.value } : { t: 'm', v: cents(f.value) });
      from = f.end;
    }
    words(line.text.slice(from));
  });
  return out;
}

const isWord = (k: Tok | undefined, list: string[]) => k?.t === 'w' && list.includes(k.s);
const isBreak = (k: Tok | undefined) => k === undefined || k.t === 'x';

/** True when the dollar figure `usd` is printed as this side's limit of the rate `ratePct`.
 * `lines` is the quote's lines, each scanned for figures. */
export function isLimit(lines: { text: string; figures: Figure[] }[], usd: number, side: LimitSide,
  ratePct: number | null, otherLimitUsd: number | null | undefined): boolean {
  if (ratePct == null) return false;
  const toks = tokenize(lines);
  const other: LimitSide = side === 'minimum' ? 'maximum' : 'minimum';
  const isOtherLimit = (k: Tok | undefined) => k?.t === 'm' && otherLimitUsd != null && k.v === cents(otherLimitUsd);
  // Is the quote written "word figure" or "figure word"? Its first limit word decides.
  const firstWord = toks.findIndex((k) => isWord(k, LIMIT_WORDS));
  const wordAfterFigure = firstWord > 0 && toks[firstWord - 1].t === 'm';

  // A statement ends at a semicolon, bar, colon, line break or full stop, unless a limit starts
  // right after it ("1.5%; Min. $3", "1.5% | $5 minimum") or the stop ends a limit word ("Min.").
  const endsStatement = (j: number): boolean => {
    const k = toks[j];
    if (k.t !== 'x' || !STATEMENT_ENDS.includes(k.s)) return false;
    if (k.s === '.' && isWord(toks[j - 1], LIMIT_WORDS)) return false;
    return !(isWord(toks[j + 1], LIMIT_WORDS) || (toks[j + 1]?.t === 'm' && isWord(toks[j + 2], LIMIT_WORDS)));
  };
  // What may sit between a percent and its limit.
  const fitsBetween = (a: number, b: number): boolean => {
    const between = toks.slice(a + 1, b);
    if (between.some((k) => k.t === 'p' || (k.t === 'm' && !isOtherLimit(k)))) return false;
    const words = between.filter((k) => k.t === 'w') as { s: string }[];
    return between.some((k) => k.t === 'x')
      ? words.every((w) => ACROSS_PUNCTUATION.includes(w.s))
      : words.length <= MAX_WORDS_APART;
  };
  // The fee's own percent for the figure at i: the first percent before it in its statement, or,
  // when none comes before it there, the first one after it. -1 when it is not the fee's percent.
  const ownPercent = (i: number): number => {
    let p = -1;
    for (let j = i - 1; j >= 0 && !endsStatement(j); j--) if (toks[j].t === 'p') { p = j; break; }
    if (p < 0) for (let j = i + 1; j < toks.length && !endsStatement(j); j++) if (toks[j].t === 'p') { p = j; break; }
    if (p < 0 || cents((toks[p] as { v: number }).v) !== cents(ratePct)) return -1;
    return fitsBetween(Math.min(p, i), Math.max(p, i)) ? p : -1;
  };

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
    if (toks[j]?.t === 'x' && [',', '('].includes(toks[j].s)) j++; // ", whichever", "(whichever"
    if (isWord(toks[j], ['which']) && isWord(toks[j + 1], ['ever'])) j++;
    return isWord(toks[j], ['whichever', 'ever']) && isWord(toks[j + 1], ['is']) && isWord(toks[j + 2], WHICHEVER[side]);
  };

  return toks.some((k, i) => {
    if (k.t !== 'm' || k.v !== cents(usd)) return false;
    const p = ownPercent(i);
    return p >= 0 && (nextTo(i) || inFormula(i, p));
  });
}
