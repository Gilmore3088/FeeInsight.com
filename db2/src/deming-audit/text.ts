// Deming's step audit, part 1: where a quote is printed. Plain code, no model. For each document
// it keeps the text each step had (every stored text, the text Rosetta trusts, Knox's first
// message, its searches and its second look), so a key line can be traced to the step that lost
// it. Rules are in docs/audit.md.

import type { StandardPage, StandardSource } from '../rosetta/convert.ts';
import { normalizeText } from '../rosetta/normalize.ts';
import { excerpt, search } from '../knox/tools.ts';
import { unquotedLines } from '../knox/second-look.ts';
import { selectFeePages } from '../knox/fee-pages.ts';
import { sourceHash, type Completion } from '../knox/completeness.ts';

/** One spelling with no white space, as the quote check compares a quote with its text. */
export const squash = (t: string) => normalizeText(t).replace(/ /g, '');
// Marks between cells that a copy of a line may keep or drop: bars, bullets, arrows, private-use
// symbols, quote marks and leader dots.
const MARKS = /[|•·→"\u2026\uf000-\uf8ff]|\.{2,}/g;
/** A text squashed, and squashed with the marks between cells taken out. */
export interface Squashed { sq: string; lo: string }
export const squashed = (t: string): Squashed => { const sq = squash(t); return { sq, lo: sq.replace(MARKS, '') }; };

// Where one cell or row of a printed line ends: a bar, a line break, a tab, a semicolon, leader dots.
const CELL = /\||\n|\t|;|\.{2,}|•/;
/** Characters (marks out) allowed between two cells of one printed row. */
export const ROW_GAP = 80;
const MAX_TRIES = 50; // places of the first cell tried, so a common word cannot make it slow

/** The cells of a quote, squashed with marks out, each with at least two characters. */
export function cellParts(quote: string): string[] {
  return quote.split(CELL).map((p) => squashed(p).lo).filter((p) => p.length >= 2);
}

/** How a quote is printed in a text: whole (`exact`); the same words with other marks between
 * cells, or its cells close together (`near`: the quote joins cells); its cells all printed but far
 * apart (`apart`: the name and the price sit in separate columns); or not at all (`none`). */
export type Found = 'exact' | 'near' | 'apart' | 'none';

export function locate(texts: Squashed[], quote: string): Found {
  const want = squashed(quote);
  if (!want.sq) return 'none';
  if (texts.some((t) => t.sq.includes(want.sq))) return 'exact';
  if (want.lo && texts.some((t) => t.lo.includes(want.lo))) return 'near';
  const parts = cellParts(quote);
  let found: Found = scattered(texts, quote) ? 'apart' : 'none';
  if (parts.length < 2) return found;
  for (const { lo: t } of texts) {
    if (!parts.every((p) => t.includes(p))) continue;
    found = 'apart';
    let at = t.indexOf(parts[0]);
    for (let n = 0; at >= 0 && n < MAX_TRIES; n++, at = t.indexOf(parts[0], at + 1)) {
      const window = t.slice(Math.max(0, at - ROW_GAP), at + ROW_GAP + want.lo.length);
      if (parts.every((p) => window.includes(p))) return 'near';
    }
  }
  return found;
}

const FIGURE = /\$\s*\.?\d[\d,]*(?:\.\d+)?|\d+(?:\.\d+)?\s*%/g;

/** True when one text holds the quote's fee name (its words before the first figure) and every
 * figure of the quote, but not together: a table whose names and prices were taken out apart. */
function scattered(texts: Squashed[], quote: string): boolean {
  const name = squashed(quote.split(FIGURE)[0]).lo;
  const figures = (quote.match(FIGURE) ?? []).map((f) => squash(f));
  if ((name.match(/[a-z]/gi) ?? []).length < 4 || !figures.length) return false;
  return texts.some((t) => t.lo.includes(name) && figures.every((f) => t.sq.includes(f)));
}

/** Printed well enough for a reader to quote it: whole, or its cells side by side. */
export const shown = (f: Found) => f === 'exact' || f === 'near';

/** A page as the audit reads it: whether Rosetta trusts its text, and how it was read. */
export interface PageView {
  page: number | null;
  method: string;
  readable: boolean;            // not marked for image reading, or read from its image (OCR)
  confidence: number | null;    // OCR page confidence, when the page was read by OCR
  lowConfidence: boolean;
  texts: Squashed[];            // its text and second reading
  anyTexts: Squashed[];         // the same, plus any untrusted text layer it holds
}

/** One document as each step saw it. Texts are squashed. */
export interface DocView {
  textId: number;
  institutionId: number;
  pages: PageView[];
  unreadPages: number;          // pages marked for image reading that hold no text read
  firstMessage: Squashed;       // Knox's first message, as today's picker builds it
  wholeExcerpt: Squashed;       // the same with no length limit
  searches: Squashed;           // every line Knox's logged searches returned
  secondLook: Squashed | null;  // the lines of Knox's second look; null when it was not asked
  secondLookEvidence: 'observed' | 'reconstructed' | 'not_asked';
}

/** Knox's report for one document, as Atlas writes it (`knox-report.json`). */
export interface KnoxDocReport {
  textId: number;
  searches?: string[];
  secondLook?: { lines: number; added: number } | null;
  completion?: Completion;
  dropped?: { feeName: string; quote: string; price?: string; problems: string[] }[];
  selection?: { linesIn: number; linesKept: number } | null; // set when Knox saw only the fee pages
}

function pageView(p: StandardPage): PageView {
  const x = p as StandardPage & { confidence?: number | null; lowConfidence?: boolean; markedText?: string };
  const method: string = p.method; // 'ocr_tesseract' once Rosetta reads scans (docs/converter.md)
  const readable = !p.needsImageReading || method === 'ocr_tesseract';
  const texts = [p.text, p.altText ?? ''].filter(Boolean).map(squashed);
  return {
    page: p.page, method: p.method, readable,
    confidence: typeof x.confidence === 'number' ? x.confidence : null, lowConfidence: x.lowConfidence === true,
    texts: readable ? texts : [], anyTexts: x.markedText ? [...texts, squashed(x.markedText)] : texts,
  };
}

/** The views of one document. `keptQuotes` are the quotes of Knox's kept fees on it: the second
 * look showed the priced lines none of them covers, so only lines Knox did not report are rebuilt. */
export function docView(
  textId: number, institutionId: number, source: StandardSource, report: KnoxDocReport | undefined, keptQuotes: string[],
  feePages = false, // the run showed Knox only the fee pages (its versions.knoxFeePages is not "off")
): DocView {
  const pages = source.pages.map(pageView);
  // Knox's first message is rebuilt from what it was shown: the fee pages when the run used them
  // (nothing for a document with no printed price), else the whole text.
  const sel = feePages ? selectFeePages(source) : null;
  const shownText = (limit?: number) => (sel ? (sel.pricedLines ? excerpt(sel.source, limit).text : '') : excerpt(source, limit).text);
  const observed = report?.completion?.sourceHash === sourceHash(source) ? report.completion.shown : null;
  return {
    textId, institutionId, pages,
    unreadPages: pages.filter((p) => !p.readable && p.anyTexts.length === 0).length,
    firstMessage: squashed(shownText()),
    wholeExcerpt: squashed(shownText(Number.POSITIVE_INFINITY)),
    searches: squashed((report?.searches ?? []).map((q) => search(source, q)).join('\n')),
    secondLook: observed ? squashed(observed.flatMap((r) => r.lines.map((l) => l.context)).join('\n')) : report?.secondLook ? squashed(unquotedLines(source, keptQuotes)) : null,
    secondLookEvidence: observed ? 'observed' : report?.secondLook ? 'reconstructed' : 'not_asked',
  };
}

/** The first readable page of the documents that prints the quote (whole or side by side). */
export function pageOf(docs: DocView[], quote: string): PageView | null {
  for (const d of docs) for (const p of d.pages) if (shown(locate(p.texts, quote))) return p;
  return null;
}

/** How the quote is printed across documents: the best of each document's result. */
export function bestFound(docs: DocView[], quote: string, texts: (d: DocView) => Squashed[]): Found {
  const rank: Found[] = ['exact', 'near', 'apart', 'none'];
  let best: Found = 'none';
  for (const d of docs) {
    const f = locate(texts(d), quote);
    if (rank.indexOf(f) < rank.indexOf(best)) best = f;
  }
  return best;
}
