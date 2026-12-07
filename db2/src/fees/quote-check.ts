// The full quote check: plain code, no model. A fee is kept only if its exact quote is in
// the stored text of its document, on the page it claims, and its price is inside that quote.
// Rules are written out in docs/fee-record.md. Change them there and here together.

import type { StandardPage, StandardSource } from '../rosetta/convert.ts';
import { MIN_FIGURE_CONFIDENCE, MIN_PAGE_CONFIDENCE } from '../rosetta/ocr.ts';
import { containsQuote, normalizeText } from '../rosetta/normalize.ts';
import { validateFee, type FeeRecord } from './record.ts';
import { isLimit, LIMIT_FORMS } from './rate-limits.ts';

/** Changes whenever the same fee and text could get a different answer. */
export const QUOTE_CHECK_VERSION = 'quote-check-5';

export interface CheckResult {
  ok: boolean;
  problems: string[];
  /** The page the quote was found on: the claimed page when it is there, otherwise the first
   * page that holds it. Null for a web page, or when the quote was not found. */
  page: number | null;
}

export interface Figures { money: number[]; percents: number[] }

// A run of digits with its commas and points, an optional dollar sign before it and an
// optional percent or cents mark after it. A run that follows a letter, digit, point or
// comma is not a figure of its own ("A4", the tail of "1.500.00").
const FIGURE = /(\$\s*)?(?<![\d.,A-Za-z])(\.?\d[\d.,]*)(\s*(?:%|percent\b|¢|cents?\b))?/gi;
const WELL_FORMED = /^(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d+))?$/; // commas only as thousands separators

/** Every money figure and every percent figure in a piece of text, as numbers.
 * Money is: a number after a dollar sign ("$30", "$1,500", "$1.500" is 1.5); a bare number
 * with a point and exactly two digits ("30.00", "1,500.00"); or a number before a cents mark
 * ("25¢", "25 cents"). A bare whole number ("30 days", "300") is not money. A number before
 * "%" or "percent" is a percent and never money. A number with misplaced commas is nothing. */
export function figuresIn(text: string): Figures {
  const out: Figures = { money: [], percents: [] };
  for (const f of scanFigures(text).figures) (f.kind === 'money' ? out.money : out.percents).push(f.value);
  return out;
}

export interface Figure { kind: 'money' | 'percent'; value: number; start: number; end: number }

/** The quote as the check reads it, and every money and percent figure in it with where it sits. */
export function scanFigures(text: string): { text: string; figures: Figure[] } {
  // Leader dots ("Coin counting........5%") are a gap between a fee's name and its price, not part
  // of the number, so a run of two or more points is read as a space (quote-check-2). A run right
  // after a digit ("1..5%", "$1..50") may be a mistyped decimal, so it is left alone and fails safe.
  const read = normalizeText(text).replace(/(?<![\d.])\.{2,}/g, ' ');
  const figures: Figure[] = [];
  for (const m of read.matchAll(FIGURE)) {
    const digits = m[2].replace(/[.,]+$/, ''); // drop sentence punctuation
    const parts = WELL_FORMED.exec(digits);
    if (!parts || !/\d/.test(parts[0])) continue;
    const value = Number(`${parts[1].replace(/,/g, '') || '0'}.${parts[2] ?? '0'}`);
    const dollar = m[1] !== undefined;
    const mark = (m[3] ?? '').trim().toLowerCase();
    const at = { start: m.index!, end: m.index! + m[0].length - (mark ? 0 : m[2].length - digits.length) };
    if (mark === '%' || mark === 'percent') { if (!dollar) figures.push({ kind: 'percent', value, ...at }); }
    else if (mark) { if (!dollar) figures.push({ kind: 'money', value: value / 100, ...at }); }
    else if (dollar || parts[2]?.length === 2) figures.push({ kind: 'money', value, ...at });
  }
  return { text: read, figures };
}

const has = (list: number[], n: number) => list.some((v) => Math.abs(v - n) < 1e-9);
const usd = (n: number) => `$${n.toFixed(2)}`;

export const FREE_PHRASE = /(?<![a-z])(free|no\s+charge|no\s+fee|n\/c|waived|included|complimentary|none)(?![a-z])/i;
// "No Maintenance Fee", "NO MONTHLY SERVICE CHARGE" (quote-check-5): the quote is one cell that is
// only "no", one to three words naming the fee, then "fee(s)" or "charge(s)", with at most plain
// punctuation after it, and at most one other cell that is a bare label of the same fee
// ("Maintenance Fee: No maintenance fee"). Any other word anywhere ("for students", "first 12
// months", "*", a bracket) may be a condition, so the quote does not count.
const NO_NAMED_FEE_CELL = /^no\s+((?:[a-z][a-z'-]*\s+){1,3})(?:fees?|charges?)[.,;!]?$/i;
// Where one cell of a printed line ends: a line break, a bar, a tab or a label's colon.
const CELL_END = /\n|\||\t|:/;
// A bullet or private-use mark in front of a cell is layout, not words.
const BULLET = /^[•·\uf000-\uf8ff-]+\s*/;
// A word that says how often, not which fee: it may sit in the name or a label without counting.
const WEAK = new Set(['monthly']);

/** The words of a fee name that tell which fee it is: three letters or more, filler left out. */
const tellingWords = (feeName: string) =>
  (normalizeText(feeName).toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => !FILLER.has(w));

/** True when the words after "no" name this fee: every one is a word of the fee's name (or
 * "monthly"), and they hold more than half of the name's telling words ("No ATM fee" does not
 * name a "Foreign ATM fee"). */
function namesTheFee(words: string[], name: string[]): boolean {
  const strong = name.filter((w) => !WEAK.has(w));
  const base = strong.length ? strong : name;
  if (!base.length || words.some((w) => !name.includes(w) && !WEAK.has(w))) return false;
  return 2 * base.filter((w) => words.includes(w)).length > base.length;
}

/** True when a cell is only a label of this fee: words of its name and filler, no figure. */
function isLabel(cell: string, name: string[]): boolean {
  if (/\d/.test(cell)) return false;
  const words = cell.toLowerCase().replace(/[.,;!]$/, '').split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((w) => /^[a-z]+$/.test(w) && (name.includes(w) || FILLER.has(w) || WEAK.has(w)));
}

/** True when the quote says that this named fee is not charged and nothing else: one "No <X>
 * Fee" cell whose words name the fee, at most one other cell that is only a label of it, and no
 * money or percent figure above zero. Waiver prose and conditions ("No monthly fee\nfor
 * students", "No monthly fee | Students only", "No ATM fee at our ATMs; $2.00 at others") never
 * count. */
export function saysNoNamedFee(quote: string, feeName: string): boolean {
  const { money, percents } = figuresIn(quote);
  if ([...money, ...percents].some((n) => n > 0)) return false;
  const name = tellingWords(feeName);
  const cells = quote.split(CELL_END).map((c) => normalizeText(c).replace(BULLET, '')).filter(Boolean);
  const free = cells.filter((c) => {
    const m = NO_NAMED_FEE_CELL.exec(c);
    return m != null && namesTheFee(m[1].toLowerCase().trim().split(/\s+/), name);
  });
  if (free.length !== 1) return false;
  const others = cells.filter((c) => c !== free[0]);
  return others.length <= 1 && others.every((c) => isLabel(c, name));
}

/** True when the quote says the fee is free: a free word (`FREE_PHRASE`) or a "No <X> Fee" cell. */
export const saysFree = (quote: string, feeName: string) =>
  FREE_PHRASE.test(normalizeText(quote)) || saysNoNamedFee(quote, feeName);

const UP_TO = /(?<![a-z])(up\s+to|not\s+to\s+exceed|no\s+more\s+than|maximum|max)(?![a-z])/i;
// Words that say nothing about which fee it is.
const FILLER = new Set(['fee', 'fees', 'charge', 'charges', 'the', 'and', 'for', 'per', 'each']);
// Ways of taking text that this check does not trust on a page marked for image reading.
// A later image-reading method is not on this list.
const TEXT_METHODS = ['pdf_text', 'html_visible', 'none'];

/** Problems with the price: is every stored number inside the quote? */
function priceProblems(r: FeeRecord): string[] {
  const p: string[] = [];
  const { money, percents } = figuresIn(r.quote);
  const upTo = UP_TO.test(normalizeText(r.quote)) || UP_TO.test(normalizeText(r.conditions ?? ''));
  const need = (n: number | null, what: string) => {
    if (n != null && !has(money, n)) p.push(`${what} ${usd(n)} is not in the quote as a dollar figure`);
  };
  switch (r.priceKind) {
    case 'flat':
      need(r.amountUsd, 'the amount');
      need(r.amountMaxUsd, 'the highest amount');
      break;
    case 'range':
      // "Up to $20" is a range from 0 to 20: the 0 is not printed, so it need not be found.
      if (!(r.amountUsd === 0 && upTo)) need(r.amountUsd, 'the lowest amount');
      need(r.amountMaxUsd, 'the highest amount');
      break;
    case 'rate': {
      if (r.ratePct != null && !has(percents, r.ratePct)) p.push(`the percent ${r.ratePct}% is not in the quote as a percent figure`);
      // A formula price ("1.5%, $3 minimum", "greater of 2% or $15"): each dollar limit is in the
      // quote as a dollar figure, and the words next to that figure make it that kind of limit.
      for (const side of ['minimum', 'maximum'] as const) {
        const n = side === 'minimum' ? r.rateMinUsd : r.rateMaxUsd;
        if (n == null) continue;
        if (!has(money, n)) p.push(`the ${side} charge ${usd(n)} is not in the quote as a dollar figure`);
        else if (!isLimit(r.quote.split('\n').map(scanFigures), n, side, r.ratePct, side === 'minimum' ? r.rateMaxUsd : r.rateMinUsd)) p.push(`the ${side} charge ${usd(n)} is in the quote but not as a ${side}: ${LIMIT_FORMS[side]}`);
      }
      break;
    }
    case 'free':
      if (!has(money, 0) && !saysFree(r.quote, r.feeName)) p.push('the quote does not say the fee is free (free, no charge, no fee, n/c, waived, included, complimentary, none, "no <fee name> fee" or $0)');
      need(r.amountMaxUsd, 'the highest amount');
      break;
    case 'varies':
      if (normalizeText(r.quote).split(' ').length < 2) p.push('the quote for a fee that varies must be at least two words');
      need(r.amountUsd, 'the amount');
      need(r.amountMaxUsd, 'the highest amount');
      break;
  }
  return p;
}

/** Does the quote hold at least one telling word of the fee's name? */
function nameIsInQuote(feeName: string, quote: string): boolean {
  const text = normalizeText(quote).toLowerCase();
  const all = normalizeText(feeName).toLowerCase().match(/[a-z]{3,}/g) ?? [];
  const telling = all.filter((w) => !FILLER.has(w));
  const wanted = telling.length ? telling : all;
  // A name with no word of three letters ("PO") must appear whole.
  if (wanted.length === 0) return text.includes(normalizeText(feeName).toLowerCase());
  return wanted.some((w) => text.includes(w));
}

/** A page read from a scan (quote-check-4). OCR can misread a digit ($30.00 as $38.00) and the
 * quote would still be found, because the stored text is the OCR text. So, on such a page:
 * 1. no price is taken from a page read with low confidence;
 * 2. the whole quote, its words and figures together, must also be in the page's second reading,
 *    made from a picture at another resolution: the two readings must agree on that line;
 * 3. every word on the quote's lines that holds one of the quote's figures must have each of its
 *    price characters read with high confidence.
 * Plain code; it can only refuse a fee, never keep one. Hamilton still holds what passes until a
 * person confirms it (ocr_unconfirmed, src/hamilton/rule.ts). */
export function scanProblems(page: StandardPage, quote: string): string[] {
  if (page.method !== 'ocr_tesseract') return [];
  if (page.confidence == null || page.confidence < MIN_PAGE_CONFIDENCE) {
    return [`the quote sits on a scanned page read with low confidence (${page.confidence ?? 'none'}, under ${MIN_PAGE_CONFIDENCE}); no price is taken from it`];
  }
  const p: string[] = [];
  if (!squash(page.checkText ?? '').includes(squash(quote))) {
    p.push('the quote is not in the second reading of the scanned page; the two readings disagree, so a figure may be misread');
  }
  const wanted = figuresIn(quote);
  const lines = quoteLines(page.text, quote);
  const seen = { money: [] as number[], percents: [] as number[] };
  for (const f of page.figures ?? []) {
    if (lines && !lines.has(f.line)) continue;
    const got = figuresIn(f.word);
    const money = got.money.filter((n) => has(wanted.money, n));
    const percents = got.percents.filter((n) => has(wanted.percents, n));
    if (!money.length && !percents.length) continue;
    seen.money.push(...money);
    seen.percents.push(...percents);
    if (f.charConf == null || f.charConf < MIN_FIGURE_CONFIDENCE) {
      p.push(`the figure "${f.word}" was read from the scan with confidence ${f.charConf ?? 'unknown'} (under ${MIN_FIGURE_CONFIDENCE}); it may be misread`);
    }
  }
  // A quoted figure with no recorded confidence on the quote's lines cannot be vouched for.
  for (const n of wanted.money.filter((v) => !has(seen.money, v))) {
    p.push(`${usd(n)} has no character confidence recorded on the quote's lines of the scanned page`);
  }
  for (const n of wanted.percents.filter((v) => !has(seen.percents, v))) {
    p.push(`${n}% has no character confidence recorded on the quote's lines of the scanned page`);
  }
  return p;
}

const squash = (t: string) => normalizeText(t).replace(/ /g, '');
const QUOTE_SPAN = 6; // lines one quote may run over

/** The lines of `text` the quote sits on (every place it is found), or null when it is found only
 * in the other reading; then every line of the page counts, which can only refuse more. */
function quoteLines(text: string, quote: string): Set<number> | null {
  const lines = text.split('\n');
  const want = squash(quote);
  const found = new Set<number>();
  for (let b = 0; b < lines.length; b++) {
    for (let a = b; a >= Math.max(0, b - QUOTE_SPAN); a--) {
      if (!squash(lines.slice(a, b + 1).join(' ')).includes(want)) continue;
      // Only the smallest run of lines: one that holds the quote without line b is found at b - 1.
      if (a === b || !squash(lines.slice(a, b).join(' ')).includes(want)) for (let i = a; i <= b; i++) found.add(i);
      break;
    }
  }
  return found.size ? found : null;
}

/** The pages of the source that hold the quote. A quote is never matched across two pages. */
function pagesWithQuote(source: StandardSource, quote: string): StandardPage[] {
  return source.pages.filter((pg) => containsQuote({ ...source, pages: [pg] }, quote).found);
}

/** The whole check. It passes only when the record is valid, the quote is in the stored
 * text on the claimed page, that page's text is trusted, the price is inside the quote and
 * the quote names the fee. */
export function checkFee(record: FeeRecord, source: StandardSource): CheckResult {
  const problems = validateFee(record);
  if (source.sourceDocumentId !== record.sourceDocumentId) problems.push('the text given is not the text of the fee\'s source document');
  if (typeof record.quote !== 'string' || typeof record.feeName !== 'string') return { ok: false, problems, page: null };

  const holders = pagesWithQuote(source, record.quote);
  const claimed = holders.find((pg) => pg.page === record.page);
  const at = claimed ?? holders[0];
  if (holders.length === 0) {
    problems.push('the quote is not in the stored text of the document');
  } else if (!claimed) {
    const where = holders.map((pg) => (pg.page == null ? 'a web page with no page number' : `page ${pg.page}`)).join(', ');
    problems.push(`the quote is not on ${record.page == null ? 'a web page (no page was given)' : `page ${record.page}`}; it was found on ${where}`);
  }
  if (at?.needsImageReading && TEXT_METHODS.includes(at.method)) {
    problems.push('the quote sits on a page marked for image reading; its text is not trusted');
  }
  if (at) problems.push(...scanProblems(at, record.quote));

  problems.push(...priceProblems(record));
  if (!nameIsInQuote(record.feeName, record.quote)) problems.push('no word of the fee name is in the quote');
  return { ok: problems.length === 0, problems, page: at?.page ?? null };
}
