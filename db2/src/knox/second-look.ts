// Knox's second look, plain code: once Knox's list has passed the quote check, find the priced
// lines near a fee family's words whose price no fee on the list quotes, and show them to Knox
// once, so it can say whether any of them prints a fee it left out. It finds lines; only Knox
// reads them, and every fee it adds goes through the same quote check. No bank names here.

import { isReadable, type StandardSource } from '../rosetta/convert.ts';
import { normalizeText } from '../rosetta/normalize.ts';
import { pickLines } from './tools.ts';

export const SECOND_LOOK_LIMIT = 6_000; // characters of lines shown in the second look

// A printed price: a dollar figure, a percent, or a free entry.
// Digit runs are bounded so a long run of digits cannot make the scan quadratic.
const PRICE_MARK = /\$\s*\.?\d{1,6}(?:,\d{3}){0,3}(?:\.\d{1,4})?|\d{1,6}(?:\.\d{1,4})?\s*%|\bfree\b|\bno (?:fee|charge|cost)\b|\bn\/c\b/gi;
const WORDS = /[a-z]{3,}/i;

/** What Knox is told in the second look. */
export function secondLookMessage(lines: string): string {
  return 'Every fee on your list passed the quote check. Second look: these lines near a fee family\'s words print a ' +
    'price that no quote on your list holds.\n\n<lines>\n' + lines + '\n</lines>\n\n' +
    'For each line, decide by the rules whether it prints a fee in the families that is not on your list yet ' +
    '(an account\'s own monthly fee or free entry, a size or tier row, a second price on the same line, a fee you ' +
    'passed over). Quote it from the text as before, searching if you need the words around it. Leave out a line ' +
    'that prints no such fee, or a fee already on your list. Reply with only the fees to add: ' +
    '{"action":"add","fees":[...]}, an empty list when there are none.';
}

/** The page text with white space and spelling squashed the way the quote check reads it, and
 * for each squashed character the place it came from in the page text. */
function squashed(text: string): { s: string; at: number[] } {
  let s = '';
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = normalizeText(text[i]);
    if (!c || c === ' ') continue;
    s += c;
    at.push(i);
  }
  return { s, at };
}

/** The characters of a page that the quotes cover, wherever each quote is printed. */
export function coveredMask(pageText: string, quotes: string[]): Uint8Array {
  const mask = new Uint8Array(pageText.length);
  const { s, at } = squashed(pageText);
  for (const q of quotes) {
    const want = normalizeText(q).replace(/ /g, '');
    if (!want) continue;
    for (let i = s.indexOf(want); i >= 0; i = s.indexOf(want, i + 1)) {
      mask.fill(1, at[i], at[i + want.length - 1] + 1);
    }
  }
  return mask;
}

/** Whether a line prints a price that no quote covers. `start` is where the line begins in the page. */
export function hasUnquotedPrice(line: string, start: number, mask: Uint8Array): boolean {
  for (const m of line.matchAll(PRICE_MARK)) {
    const from = start + m.index!;
    if (!mask.subarray(from, from + m[0].length).some((c) => c === 1)) return true;
  }
  return false;
}

/** The lines to show again: every priced line among the lines Knox's picker keeps (a family word
 * and its context, on any page, so a long document's lines past the first message count too) that
 * prints a price no handed-in quote covers. A line with no words of its own (a price under its
 * name) is shown with the nearest line with words above it. Page labels as in the first message;
 * at most `limit` characters, in document order. Empty when every priced line is covered. */
export function unquotedLines(source: StandardSource, quotes: string[], limit = SECOND_LOOK_LIMIT): string {
  const parts: string[] = [];
  let used = 0;
  for (const pg of source.pages) {
    if (!isReadable(pg)) continue; // its text is not trusted; the quote check would refuse it
    const lines = pg.text.split('\n');
    const starts: number[] = [];
    lines.reduce((at, l) => (starts.push(at), at + l.length + 1), 0);
    const mask = coveredMask(pg.text, quotes);
    const show = new Set<number>();
    for (const i of pickLines(lines)) {
      if (!hasUnquotedPrice(lines[i], starts[i], mask)) continue;
      show.add(i);
      if (!WORDS.test(lines[i].replace(PRICE_MARK, ''))) {
        for (let j = i - 1; j >= 0; j--) if (WORDS.test(lines[j])) { show.add(j); break; }
      }
    }
    if (!show.size) continue;
    const picked = [...show].sort((a, b) => a - b);
    // "..." marks words left out between two lines shown; skipped blank lines are not marked.
    const gap = (from: number, to: number) => lines.slice(from + 1, to).some((l) => l.trim());
    const body = picked.map((i, k) => (k > 0 && gap(picked[k - 1], i) ? `...\n${lines[i]}` : lines[i])).join('\n');
    const scan = pg.method === 'ocr_tesseract' ? ', scanned, read by OCR' : '';
    const part = `${pg.page == null ? '' : `[page ${pg.page}${scan}]\n`}${body}`;
    if (used + part.length > limit) { parts.push(part.slice(0, Math.max(0, limit - used))); break; }
    parts.push(part);
    used += part.length + 2;
  }
  return parts.filter((p) => p.trim()).join('\n\n');
}
