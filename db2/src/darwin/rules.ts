// Darwin's plain rules on a fee's price, applied before the model is asked: no model here.
// A fee whose recorded price is printed in its quote only as a threshold (a balance, a deposit
// total, a count or a limit the fee depends on) is not priced by that figure. Plain code catches
// it without a model call; every other case is left to the model's reading.

import { scanFigures } from '../fees/quote-check.ts';
import type { FeeRecord } from '../fees/record.ts';

// How far either side of a figure the threshold words are looked for, in characters.
const REACH = 40;

// Words right after a figure that make it a threshold: "$1,500 minimum balance", "$2,000 daily
// limit", "$5,000 in deposits", "$500 or more in deposits". A balance followed by fee, charge or
// service names a fee ("$15 minimum balance fee"), and "or more" alone may count anything ("$10
// or more pages"), so neither makes a threshold: when unsure, the model decides.
const AFTER = /^\s*(?:or\s+(?:more|less|greater|higher|lower|above|below|over|under)\s+(?:(?:in|of)\s+)?(?:(?:the|your|an?)\s+)?(?:\$|balances?\b|deposits?\b|(?:average|daily|minimum)\s+balance\b)|(?:minimum|average|daily|monthly)?\s*(?:daily\s+)?balance\b(?!\s+(?:inquir|transfer|print|fee|charge|service))|in\s+(?:deposits|balances?)\b|(?:daily\s+|per\s+day\s+)?limit\b)/i;

// Words right before a figure that make it a threshold: "balance falls below $600", "deposits over
// $5,000", "less than $100". Not "up to" ("up to $20" prints a fee's highest price) and not
// "minimum of" ("minimum of $10" is a minimum charge, a price).
const BEFORE = /(?:(?:balances?|deposits?|withdrawals?|purchases?|transactions?)\s+(?:of|is|are|falls?\s+below|drops?\s+below|reaches)|below|under|over|above|exceeds?|exceeding|less\s+than|greater\s+than|more\s+than|at\s+least|in\s+excess\s+of)\s*$/i;

/** The figures of a flat fee's recorded price that its quote prints only as thresholds, as a note,
 * or null when the price is printed as a price at least once (or the fee is not a flat price).
 * "Cash deposits over $5,000 | $0.15 per $100" priced at $5,000 is a threshold; "Overdraft
 * (items less than $5) $5.00" priced at $5 is not, since "$5.00" stands as a price. */
export function thresholdPrice(r: FeeRecord): string | null {
  if (r.priceKind !== 'flat' || !r.amountUsd) return null;
  const { text, figures } = scanFigures(r.quote);
  const printed = figures.filter((f) => f.kind === 'money' && Math.abs(f.value - r.amountUsd!) < 1e-9);
  if (!printed.length) return null;
  const threshold = (f: (typeof printed)[number]) =>
    AFTER.test(text.slice(f.end, f.end + REACH)) || BEFORE.test(text.slice(Math.max(0, f.start - REACH), f.start));
  if (!printed.every(threshold)) return null;
  const at = printed[0];
  const words = text.slice(Math.max(0, at.start - REACH), at.end + REACH).trim();
  return `the quote prints $${r.amountUsd.toFixed(2)} only as a threshold the fee depends on, not as its price ("${words}")`;
}
