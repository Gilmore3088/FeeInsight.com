// Literal source labels used by document and institution duplicate checks.
import { priceKey, type FeeRecord } from '../fees/record.ts';
import type { Family } from './prompt.ts';
import { figuresIn, FREE_PHRASE } from '../fees/quote-check.ts';

/** Distinct names on one row need distinct literal source labels, not a model's paraphrase.
 * A shared heading may occur once ("Safe Deposit Boxes: Gold ... Silver ..."). */
export function distinctPrintedLabels(a: FeeRecord, b: FeeRecord): boolean {
  const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/\s+/);
  const x = words(a.feeName), y = words(b.feeName), source = ` ${words(a.quote).join(' ')} `;
  const ax = source.indexOf(` ${x.join(' ')} `), by = source.indexOf(` ${y.join(' ')} `);
  if (ax >= 0 && by >= 0 && (ax + x.join(' ').length <= by || by + y.join(' ').length <= ax)) return true;
  let prefix = 0; while (prefix < x.length && prefix < y.length && x[prefix] === y[prefix]) prefix++;
  let suffix = 0; while (suffix < x.length - prefix && suffix < y.length - prefix && x[x.length - 1 - suffix] === y[y.length - 1 - suffix]) suffix++;
  const left = x.slice(prefix, x.length - suffix).join(' '), right = y.slice(prefix, y.length - suffix).join(' ');
  if (!left || !right || left === right || left.includes(right) || right.includes(left)) return false;
  const at = source.indexOf(` ${left} `), bt = source.indexOf(` ${right} `);
  if (!(at >= 0 && bt >= 0 && (at + left.length <= bt || bt + right.length <= at)
    && x.every((w) => source.includes(` ${w} `)) && y.every((w) => source.includes(` ${w} `)))) return false;
  const locate = (s: string) => new RegExp(`\\b${s.split(' ').join('[^\\p{L}\\p{N}]+')}\\b`, 'iu').exec(a.quote);
  const aa = locate(left), bb = locate(right); if (!aa || !bb) return false;
  const [first, second] = aa.index < bb.index ? [aa, bb] : [bb, aa];
  const priced = (s: string) => { const f = figuresIn(s); return f.money.length + f.percents.length > 0 || FREE_PHRASE.test(s); };
  return priced(a.quote.slice(first.index + first[0].length, second.index)) && priced(a.quote.slice(second.index + second[0].length));
}


/** One fee of one family at one price is kept once: a second row with the same quote (one line
 * split over products), or the same name and product, at the same price is the same fee printed
 * twice, not a new fee. The first row read is kept. */
export function dedupe<T extends { record: FeeRecord; family?: Family }>(items: T[]): T[] {
  const seen = new Set<string>(), quotes = new Map<string, FeeRecord[]>();
  return items.filter(({ record: r, family }) => {
    // Model-written condition prose is not a fee identity. Printed tier/service labels belong
    // in feeName/product; different unit/product/audience records remain available to Darwin.
    const dimensions = [r.unit, r.product, r.audience].map((s) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase()).join('|');
    const price = `${family ?? ''}|${priceKey(r)}|${dimensions}`;
    const byQuote = `q|${price}|${r.quote.replace(/\s+/g, '').toLowerCase()}`;
    const byName = `n|${price}|${r.feeName.replace(/\s+/g, ' ').trim().toLowerCase()}|${(r.product ?? '').toLowerCase()}`;
    const prior = quotes.get(byQuote) ?? [];
    if (seen.has(byName) || prior.some((old) => !distinctPrintedLabels(old, r))) return false;
    quotes.set(byQuote, [...prior, r]); seen.add(byName);
    return true;
  });
}

