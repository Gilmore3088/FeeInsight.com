// How often a price is charged, settled from the fee's own words. Plain code, no model.
// Knox names a unit for each fee; two of its readings contradict what the unit list means, so plain
// code settles them from the printed words (docs/fee-record.md):
//  - one_time is a fee the text says is charged once (a one-time charge, at opening or closing, per
//    account). A fee charged each time a service is used (a replacement card, a drilled box, a late
//    payment, a garnishment) is per_item, even when it is a single event.
//  - per_statement is the statement cycle: a charge repeated each cycle. The price of a copy or
//    printout of a statement is per copy, so per_item.
// Every other unit is kept as read. No bank names or one-off fixes belong here.

import type { Unit } from './record.ts';

/** Words that say a fee is charged once: a one-time charge, or one tied to opening, closing,
 * going dormant or inactive ("after 12 months"), or turning over an account. */
const ONCE = /one[- ]?time|\bonce\b|\bopen|\bclos|set[- ]?up|initial|enrol|terminat|escheat|unclaimed|dorman|inactiv|after \d+ (days?|months?|years?)|per account|\/\s*account/i;
/** A fee name for a copy or printout, priced per copy. */
const COPY = /\bcop(y|ies)\b|print ?outs?\b|\bprintouts?\b|\bhistory\b|\breprint/i;
/** Words that say the price is charged each statement cycle or month after all. */
const CYCLE = /cycle|monthly|per month|each month|\/\s*mo(nth)?\b/i;

export interface UnitFacts { unit: Unit; feeName: string; quote: string; conditions: string | null }

/** The unit the fee's words support: per_item for a one_time fee whose words never say it is
 * charged once, and for a statement copy read as per_statement; otherwise the unit as read. */
export function settleUnit(f: UnitFacts): Unit {
  const words = `${f.feeName} ${f.quote} ${f.conditions ?? ''}`;
  if (f.unit === 'one_time' && !ONCE.test(words)) return 'per_item';
  if (f.unit === 'per_statement' && COPY.test(f.feeName) && !CYCLE.test(words)) return 'per_item';
  return f.unit;
}
