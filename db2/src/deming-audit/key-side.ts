// Deming's step audit, part 2: what is wrong with a key line itself. Plain code, no model.
// A key line lost for one of these reasons is the key's error, not a step's (docs/audit.md).

import { asRecord, type KeyLine } from '../deming/key-file.ts';
import { familyOfKeyName } from '../deming/narrow.ts';
import { checkFee, figuresIn } from '../fees/quote-check.ts';
import type { FeeLine } from '../deming/score.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { locate, squashed, type Squashed } from './text.ts';

/** Loan, mortgage and credit-card material: out of scope (CLAUDE.md), whatever family it is filed
 * in. A card that is "debit or credit" is a debit card too, so it stays in scope. */
export const LOAN = new RegExp([
  String.raw`\bloans? (documents?|payoff|payments?|statements?|modification|extension|application)`, String.raw`\bto loans?\b`,
  'mortgage', 'subordinat', 'lien release', 'home equity', String.raw`\bheloc\b`, 'escrow', 'payoff',
  String.raw`(?<!debit(?: card)?\s*(?:or|/|&|and)\s*)credit card`,
].join('|'), 'i');

// Words after which a fee's name has ended and its conditions begin ("waived for members with a loan").
const CONDITION = /\b(?:waived|unless|if|when|except)\b/i;

/** The words that name a fee in its own cell: before its price, before any condition. */
export function ownName(quote: string, price: Pick<FeeLine, 'priceKind' | 'amountUsd' | 'ratePct'>): string {
  const cell = ownCell(quote, price);
  return cell.split(/\$|\d+(?:\.\d+)?\s*%|\b(?:free|no (?:charge|fee|cost)|n\/c|varies)\b/i)[0].replace(/\([^)|]*\)?/g, ' ').split(CONDITION)[0];
}

const CELLS = /\||\n|\t|;/;
// The words that print a free or a varying price, for finding a free or varying fee's own cell.
const FREE_WORDS = /\b(free|no (?:charge|fee|cost)|n\/c|none|waived|complimentary)\b/i;
const VARIES_WORDS = /\b(var(?:y|ies|iable)|depend|based on|see )/i;
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

/** The part of a quote that is this fee's own: the cell that prints its price and the cells of
 * words just before it (its name), back to the previous priced cell. A quote that runs on over
 * several fees holds other fees' names too; only this part says what this fee is. A price not
 * found (free, varies) gives the first cell. */
export function ownCell(quote: string, price: Pick<FeeLine, 'priceKind' | 'amountUsd' | 'ratePct'>): string {
  const cells = quote.split(CELLS);
  const figs = cells.map((c) => figuresIn(c));
  const priced = (i: number) => figs[i].money.length + figs[i].percents.length > 0;
  const at = cells.findIndex((c, i) => {
    if (price.priceKind === 'rate') return figs[i].percents.some((p) => price.ratePct != null && near(p, price.ratePct));
    if (price.priceKind === 'free') return FREE_WORDS.test(c) || figs[i].money.some((m) => near(m, 0));
    if (price.priceKind === 'varies') return VARIES_WORDS.test(c);
    return figs[i].money.some((m) => price.amountUsd != null && near(m, price.amountUsd));
  });
  if (at < 0) return cells.find((c) => /[a-z]/i.test(c)) ?? quote;
  let from = at;
  while (from > 0 && !priced(from - 1)) from--;
  return cells.slice(from, at + 1).map((c) => c.trim()).filter(Boolean).join(' | ');
}

/** Why a key line is outside what DB2 reads, or null: no family, or loan material in its own name. */
export function outOfScope(l: KeyLine): string | null {
  if (familyOfKeyName(l.feeName) == null) return 'outside the families';
  if (LOAN.test(ownName(l.quote, l))) return 'loan, mortgage or credit-card material';
  return null;
}

// Words that say how a fee is charged, not which fee it is.
const NOT_A_NAME = new Set(['per', 'item', 'items', 'each', 'fee', 'fees', 'charge', 'charges', 'month', 'monthly',
  'day', 'daily', 'year', 'free', 'none', 'minimum', 'maximum', 'plus', 'and', 'the', 'for', 'max', 'min', 'hour',
  'statement', 'cycle', 'transaction', 'occurrence', 'request', 'copy', 'page', 'over', 'under', 'after']);

/** True when the quote holds no word that could name a fee ("$25.00 per item", "Free"). */
export function noFeeName(quote: string): boolean {
  const words = quote.toLowerCase().match(/[a-z]{3,}/g) ?? [];
  return !words.some((w) => !NOT_A_NAME.has(w));
}

const PRICE_PROBLEM = /^the (amount|lowest amount|highest amount|percent|minimum charge|maximum charge)/;

/** The key's own price is not printed in its own quote: a dollar amount or percent the quote does
 * not hold. A free line is not judged here: "No Maintenance Fee" or "N/A" says free in words the
 * quote check does not list, which is no error of the key's. */
export function priceNotInQuote(l: KeyLine): boolean {
  if (l.priceKind === 'varies' || l.priceKind === 'free') return false;
  const r = asRecord(l);
  const source = storedTextSource(r.sourceDocumentId, l.quote, null);
  return checkFee(r, source).problems.some((p) => PRICE_PROBLEM.test(p));
}

export interface OwnText { institutionId: number; text: string; pageStarts: number[] | null }

/** A stored text's pages, squashed, as `keyDefect` reads them. */
export const ownPages = (textId: number, own: OwnText) =>
  storedTextSource(textId, own.text, own.pageStarts).pages.map((p) => squashed(p.text));

/** Why a key line is the key's own defect, or null. `own` is the squashed pages of the stored text
 * the line was recorded from, when the run has it; without it that check is skipped (unknown, not passed). */
export function keyDefect(l: KeyLine, own: Squashed[] | undefined): string | null {
  if (own) {
    const f = locate(own, l.quote);
    if (f === 'none') return 'quote not in its own stored text';
  }
  if (noFeeName(l.quote)) return 'quote holds no fee name';
  if (priceNotInQuote(l)) return 'price not printed in its own quote';
  return null;
}
