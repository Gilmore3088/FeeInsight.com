// Whether two quotes are provably the same printed line of a document: one quote's words sit,
// in order, inside the other's, starting where a cell or row of the other starts. Plain code, no
// model. The rule is in docs/scoring.md ("Same printed line").

// Where a cell or row of a fee table starts: after a bar, a line break, a tab, a semicolon, a
// colon, a run of leader dots, a bullet or a spaced dash. A quote is a copy of the stored text, so
// only the breaks between words differ between two copies of one line, never the words.
const CELL_BREAK = /\||\n|\t|;|:|\.{2,}|•|\s[-–—]\s/;

/** A quote's words in one form: lower case, apostrophes dropped ("Cashier’s" and "Cashier's" are
 * one word), amounts kept as printed ("$30.00", "1.5%"), everything else a break. */
export function lineWords(text: string): string[] {
  return text.toLowerCase().replace(/[’'`]/g, '').match(/[a-z0-9$%]+(?:[.,]\d+)*%?/g) ?? [];
}

/** A quote's words, and the places where one of its cells or rows starts. */
function cells(text: string): { words: string[]; starts: number[] } {
  const words: string[] = [], starts: number[] = [];
  for (const cell of text.split(CELL_BREAK)) {
    const w = lineWords(cell);
    if (w.length) { starts.push(words.length); words.push(...w); }
  }
  return { words, starts };
}

// A word that is a price: "$25.00", "$7", "3%".
const PRICE_WORD = /^\$\d|^\d+(?:[.,]\d+)*%$/;

/** True when every word of `inner`, in order, sits in `outer` starting at one of its cells (or,
 * with `acrossColumns`, right after a price of another column). So
 * "NSF Fee | $30.00" sits in "NSF Fee | $30.00 per item | Stop Payment | $25", while "Overdraft Fee
 * $30" does not sit in "Extended Overdraft Fee $30": it starts inside another fee's name. */
export function quoteWithin(inner: string, outer: string, acrossColumns = false): boolean {
  const want = lineWords(inner);
  if (want.length === 0) return false;
  const { words, starts } = cells(outer);
  const at = (s: number) => want.every((w, i) => words[s + i] === w);
  if (starts.some(at)) return true;
  if (!acrossColumns) return false;
  // Two columns read across: a row of the other column ends in its price, then this row starts.
  return words.some((w, s) => s > 0 && PRICE_WORD.test(words[s - 1]) && at(s));
}

/** The quote of the two that sits inside the other (see `quoteWithin`), or null when neither does. */
export function innerQuote(a: string, b: string, acrossColumns = false): string | null {
  return quoteWithin(a, b, acrossColumns) ? a : quoteWithin(b, a, acrossColumns) ? b : null;
}
