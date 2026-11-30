// Is a dollar figure in a rate fee's quote its minimum or maximum charge? Plain code, part of the
// quote check (docs/fee-record.md). The word must be tied to that figure, in the same clause:
// "$3 minimum", "minimum $3", "min $3", "minimum charge of $3", or a formula that sets the figure
// against the percent ("greater of 2% or $15", "$5 or 1%, whichever is greater"). A threshold the
// percent applies to ("greater than $100", "up to $500", "at least $1,000 balance") is not a limit.

import type { Figure } from './quote-check.ts';

export type LimitSide = 'minimum' | 'maximum';

export const LIMIT_FORMS: Record<LimitSide, string> = {
  minimum: 'print it as a minimum next to the figure ("$3 minimum", "minimum $3", "min $3", "minimum charge of $3") or as a formula ("greater of 2% or $15", "$5 or 1%, whichever is greater"); "greater than", "over", "up to" or "at least" an amount is a threshold, not a minimum',
  maximum: 'print it as a maximum next to the figure ("$25 maximum", "maximum $25", "max $25", "capped at $25") or as a formula ("lesser of 3% or $10", "$10 or 3%, whichever is less"); "up to", "no more than" or "under" an amount is a threshold, not a maximum',
};

const WORDS: Record<LimitSide, { near: string; of: string; whichever: string; other: string }> = {
  minimum: { near: 'minimum|min', of: 'greater|greatest|higher|larger', whichever: 'greater|higher|more|larger', other: 'maximum|max|cap|capped' },
  maximum: { near: 'maximum|max|cap|capped', of: 'lesser|least|lower|smaller', whichever: 'less|lesser|lower|smaller', other: 'minimum|min' },
};
// Words that may sit between a limit word and its figure ("minimum charge of $3", "capped at $25").
const BETWEEN = '(?: (?:charge|fee|amount|of|is|at|a)){0,3}';
const SOME_WORDS = '(?: [a-z]+){0,4}'; // "2% of the check amount or $15"

/** The quote with each figure as one token: money as "m<cents>c", a percent as "p". */
function tokens(text: string, figures: Figure[]): string {
  let out = '', from = 0;
  for (const f of figures) {
    out += `${text.slice(from, f.start)} ${f.kind === 'percent' ? 'p' : `m${Math.round(f.value * 100)}c`} `;
    from = f.end;
  }
  return (out + text.slice(from)).toLowerCase();
}
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/** True when the dollar figure `usd` is printed as this side's limit of the rate. */
export function isLimit(scanned: { text: string; figures: Figure[] }, usd: number, side: LimitSide): boolean {
  const tag = `m${Math.round(usd * 100)}c`;
  const w = WORDS[side];
  const near = [
    new RegExp(`(?:^| )${tag} (?:${w.near})(?: |$)`),
    new RegExp(`(?:^| )(?:${w.near})${BETWEEN} ${tag}(?! (?:${w.other})(?: |$))(?: |$)`),
  ];
  const formula = [
    new RegExp(`(?:^| )(?:${w.of}) of (?:p${SOME_WORDS} or ${tag}|${tag} or p)(?: |$)`),
    new RegExp(`(?:^| )(?:p${SOME_WORDS} or ${tag}|${tag} or p)${SOME_WORDS}(?: ,)? which ?ever is (?:${w.whichever})(?: |$)`),
  ];
  // Sentences end at a full stop, semicolon or line break; clauses also at a comma, bracket, bar
  // or colon. Figures are tokens by now, so no point inside a number is left to split on.
  for (const sentence of tokens(scanned.text, scanned.figures).split(/[.;!?\n]/)) {
    const withCommas = squash(sentence.replace(/,/g, ' , ').replace(/[^a-z0-9, ]/g, ' '));
    if (formula.some((re) => re.test(withCommas))) return true;
    for (const clause of sentence.split(/[,()[\]|:]/)) {
      if (near.some((re) => re.test(squash(clause.replace(/[^a-z0-9 ]/g, ' '))))) return true;
    }
  }
  return false;
}
