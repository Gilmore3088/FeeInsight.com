// Deming's step audit, part 2: what is wrong with a key line itself. Plain code, no model.
// A key line lost for one of these reasons is the key's error, not a step's (docs/audit.md).

import { asRecord, type KeyLine } from '../deming/key-file.ts';
import { familyOfKeyName } from '../deming/narrow.ts';
import { checkFee } from '../fees/quote-check.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { locate, squashed, type Squashed } from './text.ts';

/** Loan, mortgage and credit-card material: out of scope (CLAUDE.md), whatever family it is filed in. */
export const LOAN = /\bloans?\b|mortgage|subordinat|lien release|home equity|\bheloc\b|credit card|escrow|payoff/i;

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

/** A stored text's pages, squashed, as `keySideReason` reads them. */
export const ownPages = (textId: number, own: OwnText) =>
  storedTextSource(textId, own.text, own.pageStarts).pages.map((p) => squashed(p.text));

/** Why a key line is the key's error, or null. `own` is the squashed pages of the stored text the
 * line was recorded from, when the run has it; without it that check is skipped (unknown, not passed). */
export function keySideReason(l: KeyLine, own: Squashed[] | undefined): string | null {
  if (familyOfKeyName(l.feeName) == null) return 'outside the families';
  if (LOAN.test(l.quote)) return 'loan, mortgage or credit-card material';
  if (own) {
    const f = locate(own, l.quote);
    if (f === 'none') return 'quote not in its own stored text';
  }
  if (noFeeName(l.quote)) return 'quote holds no fee name';
  if (priceNotInQuote(l)) return 'price not printed in its own quote';
  return null;
}
