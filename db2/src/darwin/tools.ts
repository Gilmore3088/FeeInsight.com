// Darwin's tools, all plain code: the shared quote check turned into one reason code, the lines
// of the text around a quote, a search of the text, and a check that a suggested correction is
// printed in the text. No model here.

import { isReadable, type StandardPage, type StandardSource } from '../rosetta/convert.ts';
import { containsQuote, normalizeText } from '../rosetta/normalize.ts';
import { checkFee } from '../fees/quote-check.ts';
import { AUDIENCES, validateFee, type Audience, type FeeRecord } from '../fees/record.ts';
import type { Reason } from './prompt.ts';
import { isFamily } from '../fees/families.ts';

export const LINES_ABOVE = 10;   // headings and account names usually sit above a fee line
export const LINES_BELOW = 4;
const QUOTE_SPAN = 8;            // a quote may run over this many lines at most
const SEARCH_HITS = 25;

export interface PlainResult { reason: Reason | null; problems: string[]; page: number | null }

/** The shared quote check (src/fees), as one reason. A quote found on another page than the
 * one recorded is checked again on that page, since the page is a fact of the text. */
export function plainCheck(record: FeeRecord, source: StandardSource): PlainResult {
  const invalid = validateFee(record);
  if (invalid.length) return { reason: 'bad_record', problems: invalid, page: record.page };
  let result = checkFee(record, source);
  if (!result.ok && result.page !== record.page && result.problems.some((p) => p.startsWith('the quote is not on'))) {
    result = checkFee({ ...record, page: result.page }, source);
  }
  if (result.ok) return { reason: null, problems: [], page: result.page };
  return { reason: reasonOf(result.problems), problems: result.problems, page: result.page };
}

/** The first reason in order of weight: no text, then no price, then no name. */
export function reasonOf(problems: string[]): Reason {
  const any = (re: RegExp) => problems.some((p) => re.test(p));
  if (any(/not in the stored text|not the text of|image reading|quote is not on|quote is missing/)) return 'quote_not_in_text';
  if (any(/not in the quote|does not say the fee is free|in the quote but not as a (minimum|maximum)/)) return 'amount_not_in_quote';
  if (any(/must be at least two words/)) return 'quote_too_short';
  if (any(/no word of the fee name/)) return 'name_not_in_quote';
  return 'bad_record';
}

const squash = (t: string) => normalizeText(t).replace(/ /g, '');
// A page read from a scan says so: its figures came from OCR and may be misread.
const label = (page: number | null, scan = false) => (page == null ? '' : `[page ${page}${scan ? ', scanned, read by OCR' : ''}]`);

/** The lines that hold the quote on a page: [first, last], or null. */
export function locate(lines: string[], quote: string): [number, number] | null {
  const wanted = squash(quote);
  if (!wanted) return null;
  const holds = (a: number, b: number) => squash(lines.slice(a, b + 1).join(' ')).includes(wanted);
  for (let b = 0; b < lines.length; b++) {
    if (!holds(Math.max(0, b - QUOTE_SPAN), b)) continue;
    let a = b;
    while (!holds(a, b)) a--;
    return [a, b];
  }
  return null;
}

/** The lines around the quote, under its page label, with the quote's lines marked ">". */
export function context(source: StandardSource, quote: string, page: number | null): string {
  const pages = [...source.pages].sort((x, y) => Number(y.page === page) - Number(x.page === page));
  for (const pg of pages) {
    const lines = pg.text.split('\n');
    const at = locate(lines, quote);
    if (!at) continue;
    const from = Math.max(0, at[0] - LINES_ABOVE), to = Math.min(lines.length - 1, at[1] + LINES_BELOW);
    const shown = lines.slice(from, to + 1).map((l, i) => `${from + i >= at[0] && from + i <= at[1] ? '>' : ' '} ${l}`);
    return [label(pg.page, pg.method === 'ocr_tesseract'), ...shown].filter(Boolean).join('\n');
  }
  return 'The quote could not be placed on one line of the text. Search the text if you need it.';
}

/** Lines holding the query (any case), with their page, at most 25. */
export function search(source: StandardSource, query: string): string {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return 'The query is too short.';
  const hits: string[] = [];
  for (const pg of source.pages as StandardPage[]) {
    if (!isReadable(pg)) continue;
    for (const line of pg.text.split('\n')) {
      if (line.toLowerCase().includes(q)) hits.push(`${label(pg.page, pg.method === 'ocr_tesseract')} ${line.trim()}`.trim());
      if (hits.length >= SEARCH_HITS) return hits.join('\n');
    }
  }
  return hits.length ? hits.join('\n') : `No line holds "${query}".`;
}

export interface Correction { family?: string; product?: string; audience?: Audience }

/** Only corrections the text supports are kept: a known fee type, a product printed in the
 * text, an audience from the list. Anything else is left out, so Darwin cannot invent. */
export function checkCorrection(raw: any, source: StandardSource): Correction | null {
  const out: Correction = {};
  if (typeof raw?.family === 'string' && isFamily(raw.family)) out.family = raw.family;
  if (typeof raw?.product === 'string' && raw.product.trim() && containsQuote(source, raw.product.trim()).found) out.product = raw.product.trim();
  if (AUDIENCES.includes(raw?.audience)) out.audience = raw.audience;
  return Object.keys(out).length ? out : null;
}
