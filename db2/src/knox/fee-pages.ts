// Knox's fee-page selection, plain code: before the first message is built, keep only the parts of
// a long document that print a price (a dollar figure, a percent, a free entry, "varies"), each
// with a few lines around it and the nearest heading above, and mark every gap. A document that
// prints no price at all is not read. The selection is only what Knox is shown: the quote check,
// Knox's searches, the second look and Darwin all read the whole stored text.

import { isReadable, type StandardPage, type StandardSource } from '../rosetta/convert.ts';
import { normalizeText } from '../rosetta/normalize.ts';
import { figuresIn, FREE_PHRASE } from '../fees/quote-check.ts';

export const FEE_PAGES_VERSION = 'knox-fee-pages-1';

/** A document with fewer characters than this is shown whole (still not read with no price). */
export const SHORT_DOC_CHARS = 4_000;
/** Lines with words kept above and below a priced line; blank lines are kept but do not count. */
export const LINES_BEFORE = 3;
export const LINES_AFTER = 2;
/** How far above a window the nearest heading is looked for, and how long a heading may be. */
export const HEADING_LOOKBACK = 60;
export const HEADING_MAX_CHARS = 80;
/** A gap shorter than this many lines is kept rather than marked: the marker would cost as much. */
export const MIN_GAP_LINES = 3;

/** The window sizes, so the offline proof (scripts/fee-pages-proof.ts) can compare settings. */
export interface Windows { before: number; after: number; shortChars: number }
export const WINDOWS: Windows = { before: LINES_BEFORE, after: LINES_AFTER, shortChars: SHORT_DOC_CHARS };

export const NO_PRICES_NOTE = 'no printed prices; not read';
export const NO_READABLE_PAGE_NOTE = 'no readable page (every page needs image reading and none was read); not read';

// A printed price is first what the quote check itself reads as one (src/fees/quote-check.ts:
// money, percents, cents and its free words), so the two cannot drift; on top of that a few forms
// Knox may hand in or OCR may print. Digit runs are bounded so a long run cannot make a scan slow.
const EXTRA_PRICES = [
  /(?:^|[^\d.,])S\d{1,5}\.\d{2}(?![\d%])/,             // OCR's "S25.00" for "$25.00"
  /\b\d{1,6}\s*(?:dollars?|usd)\b/i,                  // 25 dollars
  /\bno[- ](?:fees?|charges?|cost)\b/i,               // "no fees for", "no cost"
  /\bvar(?:y|ies)\b|\bat cost\b|\bactual cost\b|\bcost plus\b/i, // a price that varies
  /(?:^|\|)\s*(?:n\/a|-)\s*(?:\||$)/i,                // a table cell that says there is no charge
];

/** Whether a line prints a price, a free entry or a price that varies. */
export function isPriceLine(line: string): boolean {
  const { money, percents } = figuresIn(line);
  if (money.length || percents.length || FREE_PHRASE.test(normalizeText(line))) return true;
  return EXTRA_PRICES.some((p) => p.test(line));
}

const SENTENCE_END = /[.,;)]\s*$/;
const HAS_WORD = /[a-z]{3,}/i;

/** A heading: a short line with words and no price that reads as a label, not a sentence: in
 * capitals, ending in ":", or standing after a blank line (or first on the page). */
export function isHeading(line: string, before = ''): boolean {
  const t = line.trim();
  if (!t || t.length > HEADING_MAX_CHARS || !HAS_WORD.test(t) || isPriceLine(t) || SENTENCE_END.test(t)) return false;
  const letters = t.replace(/[^a-z]/gi, '');
  return letters === letters.toUpperCase() || t.endsWith(':') || !before.trim();
}

/** The marker put where lines were left out. */
export const skipMarker = (n: number) => `[... ${n} line${n === 1 ? '' : 's'} skipped ...]`;

/** Indices of the lines of one page to keep: every priced line, LINES_BEFORE and LINES_AFTER
 * lines with words around it, and the nearest heading above each window. */
export function keepLines(lines: string[], w: Windows = WINDOWS): number[] {
  const keep = new Set<number>();
  const reach = (from: number, step: -1 | 1, count: number): number => {
    let j = from, n = 0;
    while (n < count && j + step >= 0 && j + step < lines.length) {
      j += step;
      keep.add(j);
      if (lines[j].trim()) n++;
    }
    return j;
  };
  lines.forEach((line, i) => {
    if (!isPriceLine(line)) return;
    keep.add(i);
    const top = reach(i, -1, w.before);
    reach(i, 1, w.after);
    for (let j = top - 1; j >= 0 && j >= top - HEADING_LOOKBACK; j--) {
      if (isHeading(lines[j], j > 0 ? lines[j - 1] : '')) { keep.add(j); break; }
    }
  });
  // Close gaps too small to be worth a marker.
  const sorted = [...keep].sort((a, b) => a - b);
  for (let k = 1; k < sorted.length; k++) {
    const gap = sorted[k] - sorted[k - 1] - 1;
    if (gap > 0 && gap < MIN_GAP_LINES) for (let j = sorted[k - 1] + 1; j < sorted[k]; j++) keep.add(j);
  }
  return [...keep].sort((a, b) => a - b);
}

/** The kept lines of one page joined, with a marker for each run of lines left out. */
export function trimPage(text: string, w: Windows = WINDOWS): { text: string; linesIn: number; linesKept: number; priced: number } {
  const lines = text.split('\n');
  const kept = keepLines(lines, w);
  const out: string[] = [];
  let next = 0;
  for (const i of kept) {
    if (i > next) out.push(skipMarker(i - next));
    out.push(lines[i]);
    next = i + 1;
  }
  if (kept.length && next < lines.length) out.push(skipMarker(lines.length - next));
  return { text: out.join('\n'), linesIn: lines.length, linesKept: kept.length, priced: lines.filter(isPriceLine).length };
}

export interface Selection {
  source: StandardSource;   // what Knox is shown; never used to check a quote
  linesIn: number;          // lines of the readable pages
  linesKept: number;        // lines shown (markers not counted)
  pricedLines: number;      // lines that print a price; 0 means the document is not read
  readablePages: number;    // pages Knox may quote; 0 means there is nothing to read at all
  trimmed: boolean;         // false when the document was short and shown whole
}

/** Count lines on the readable pages: the only text Knox may quote. */
const readablePages = (s: StandardSource) => s.pages.filter(isReadable);

/** The fee pages of a document. A short document is shown whole; a document with no priced line
 * on any readable page has `pricedLines` 0 and is not read. Pages keep their number and method, so
 * their labels (and "scanned, read by OCR") are shown as before; a page with nothing kept is left out. */
export function selectFeePages(source: StandardSource, w: Windows = WINDOWS): Selection {
  const pages = readablePages(source);
  const linesIn = pages.reduce((n, p) => n + p.text.split('\n').length, 0);
  const pricedLines = pages.reduce((n, p) => n + p.text.split('\n').filter(isPriceLine).length, 0);
  const chars = pages.reduce((n, p) => n + p.text.length, 0);
  if (chars < w.shortChars || pricedLines === 0) {
    return { source, linesIn, linesKept: linesIn, pricedLines, readablePages: pages.length, trimmed: false };
  }
  let linesKept = 0;
  const kept: StandardPage[] = [];
  for (const p of pages) {
    const t = trimPage(p.text, w);
    linesKept += t.linesKept;
    if (t.linesKept) kept.push({ ...p, text: t.text, altText: undefined, checkText: undefined });
  }
  const textChars = kept.reduce((n, p) => n + p.text.length, 0);
  return { source: { ...source, pages: kept, textChars }, linesIn, linesKept, pricedLines, readablePages: pages.length, trimmed: true };
}
