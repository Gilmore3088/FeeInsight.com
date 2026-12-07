// How often a price is charged, settled from the fee's own words. Plain code, no model.
// Knox names a unit for each fee; three of its readings contradict what the unit list means, so
// plain code settles them from the printed words (docs/fee-record.md):
//  - one_time is a fee the text says is charged once (a one-time charge, at opening or closing, per
//    account). A fee charged each time a service is used (a replacement card, a drilled box, a late
//    payment, a garnishment) is per_item, even when it is a single event.
//  - The other way round: closing an account early, turning it over to the state, or closing or
//    transferring an IRA happens once to an account, so such a fee read as per_item is one_time,
//    unless its words say it repeats each month, cycle or year.
//  - per_statement is the statement cycle: a charge repeated each cycle. The price of a copy or
//    printout of a statement is per copy, so per_item.
// Every other unit is kept as read. No bank names or one-off fixes belong here.

import type { Unit } from './record.ts';

/** Words that say a fee is charged once: a one-time charge, or one tied to opening, closing,
 * going dormant or inactive ("after 12 months"), or turning over an account. */
const ONCE = /one[- ]?time|\bonce\b|\bopen|\bclos|set[- ]?up|initial|enrol|terminat|escheat|unclaimed|dorman|inactiv|after \d+ (days?|months?|years?)|per account|\/\s*account/i;
/** Words for the end of an account, by family: closing or cancelling it (early_closure, ira), or
 * also turning it over to the state (dormant). */
const ACCOUNT_END: Record<string, RegExp> = {
  early_closure: /\bclos|terminat|cancel/i,
  ira: /\bclos|terminat|cancel/i,
  dormant: /\bclos|terminat|cancel|escheat|unclaimed|per account|\/\s*account/i,
};
/** Words that say the price is charged per event, not once to the account. */
const PER_EVENT = /per item|\bnotices?\b|\bnotification\b|\beach\b|per notice|per transfer|per withdrawal|transaction|\/\s*transfer|per occurrence|per check/i;
/** A fee name for a copy or printout, priced per copy. */
const COPY = /\bcop(y|ies)\b|print ?outs?\b|\bprintouts?\b|\bhistory\b|\breprint/i;
/** Words that say the price is charged each statement cycle or month after all. */
const CYCLE = /cycle|monthly|per month|each month|\/\s*mo(nth)?\b/i;
/** Words that say a price repeats over time. */
const REPEATS = /cycle|monthly|per month|each month|\/\s*mo(nth)?\b|per year|yearly|annual/i;

export interface UnitFacts { unit: Unit; feeName: string; quote: string; conditions: string | null; family?: string | null }

/** The unit the fee's words support: per_item for a one_time fee whose words never say it is
 * charged once; one_time for an account's closing or turn-over fee read as per_item; per_item
 * for a statement copy read as per_statement; otherwise the unit as read. */
export function settleUnit(f: UnitFacts): Unit {
  const words = `${f.feeName} ${f.quote} ${f.conditions ?? ''}`;
  if (f.unit === 'one_time' && !ONCE.test(words)) return 'per_item';
  const end = ACCOUNT_END[f.family ?? ''];
  if (f.unit === 'per_item' && end?.test(`${f.feeName} ${f.quote}`)
    && !REPEATS.test(words) && !PER_EVENT.test(words)) return 'one_time';
  if (f.unit === 'per_statement' && COPY.test(f.feeName) && !CYCLE.test(words)) return 'per_item';
  return f.unit;
}
