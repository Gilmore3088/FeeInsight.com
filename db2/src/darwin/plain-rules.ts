// Two rules on one institution's kept fees, in plain code, run with the twin rule (markTwins)
// after every document is checked. Neither changes a record.
//  - not_a_fee_name (kept, flagged; Hamilton holds it): the fee's name is not a printed fee name
//    but a price, a percentage or the wrapped tail of a sentence ("$10.01 - $20.00", "2% of the
//    transaction amount", "withdrawal, or other electronic means)"). The fee may well be right,
//    but the record does not say which fee it is, so a person names it before it is published.
//  - free_allowance (rejected): a free fee whose words are an allowance of a fee of the same type
//    and product that the same document prices ("Starter set free", "two per month", "first set",
//    "up to $100 in coin"). docs/scoring.md: free uses of a priced fee are that fee's
//    conditions, not a fee.

import type { Verdict } from './check.ts';

const PRICE_OR_RATE_NAME = /^\s*(\$|\d+(\.\d+)?\s*%)/;
const ALLOWANCE = /\b(first|starter)\b|\b(one|two|three|four|five|\d+)\s+(free\s+)?(per|each|a)\s+(month|statement|cycle|year)\b|\bup to \$[\d,.]+ in\b/i;

/** True when a name is a price, a percentage or the tail of a wrapped sentence, not a fee name. */
export function notAFeeName(feeName: string): boolean {
  const opens = (feeName.match(/\(/g) ?? []).length, closes = (feeName.match(/\)/g) ?? []).length;
  return PRICE_OR_RATE_NAME.test(feeName) || closes > opens;
}

/** True when a free fee's name or quote words it as an allowance. */
export function allowanceWords(name: string, quote: string): boolean {
  return ALLOWANCE.test(name) || ALLOWANCE.test(quote);
}

const priced = (v: Verdict) => v.record.priceKind !== 'free' && v.record.priceKind !== 'varies';

/** The verdicts with both rules applied to the kept fees; fees in equal fees out. */
export function markPlainRules(verdicts: Verdict[]): Verdict[] {
  return verdicts.map((v) => {
    if (v.verdict !== 'kept') return v;
    const r = v.record;
    if (notAFeeName(r.feeName)) {
      return { ...v, verdict: 'kept', reason: 'not_a_fee_name', note: `"${r.feeName}" is a price, a percentage or a sentence's tail, not the fee's printed name; held until a person names the fee` };
    }
    if (r.priceKind === 'free' && allowanceWords(r.feeName, r.quote)) {
      const of = verdicts.find((o) => o.verdict === 'kept' && o !== v && o.family === v.family
        && o.record.institutionId === r.institutionId && o.record.sourceDocumentId === r.sourceDocumentId
        && (o.record.product ?? null) === (r.product ?? null) && priced(o));
      if (of) return { ...v, verdict: 'rejected', reason: 'free_allowance', note: `free uses of "${of.record.feeName}", which this document prices: a condition of that fee, not a fee` };
    }
    return v;
  });
}
