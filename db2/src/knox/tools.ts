// Knox's tools, all plain code: pick the parts of a document that mention the three families,
// search the document for more, and run the quote check on what Knox hands in.

import type { StandardSource } from '../rosetta/convert.ts';
import { checkFee, type CheckResult } from '../fees/quote-check.ts';
import type { FeeRecord } from '../fees/record.ts';

// Words that point at overdraft, NSF or monthly maintenance lines. Generic, never bank-specific.
const FAMILY_WORDS = /overdr|overdraw|courtesy|bounce|paid item|insufficient|non-?sufficient|\bnsf\b|returned|return item|unpaid|maintenance|monthly|service charge|service fee|account fee|minimum balance|below minimum|per statement|statement cycle/i;
const CONTEXT_LINES = 2;
export const EXCERPT_LIMIT = 60_000; // characters sent in the first message
const SEARCH_HITS = 25;

const label = (page: number | null) => (page == null ? '' : `[page ${page}]\n`);

/** The lines of each page that mention a family, with two lines either side, under page labels. */
export function excerpt(source: StandardSource, limit = EXCERPT_LIMIT): { text: string; shownChars: number; totalChars: number } {
  const totalChars = source.pages.reduce((n, p) => n + p.text.length, 0);
  const parts: string[] = [];
  let used = 0;
  for (const pg of source.pages) {
    if (pg.needsImageReading) continue; // its text is not trusted; the quote check would refuse it
    const lines = pg.text.split('\n');
    const keep = new Set<number>();
    lines.forEach((l, i) => {
      if (!FAMILY_WORDS.test(l)) return;
      for (let j = Math.max(0, i - CONTEXT_LINES); j <= Math.min(lines.length - 1, i + CONTEXT_LINES); j++) keep.add(j);
    });
    if (!keep.size) continue;
    const chunks: string[] = [];
    let last = -2;
    for (const i of [...keep].sort((a, b) => a - b)) {
      if (i !== last + 1 && chunks.length) chunks.push('...');
      chunks.push(lines[i]);
      last = i;
    }
    const block = label(pg.page) + chunks.join('\n');
    if (used + block.length > limit) {
      parts.push(block.slice(0, Math.max(0, limit - used)));
      used = limit;
      break;
    }
    parts.push(block);
    used += block.length;
  }
  const text = parts.join('\n\n');
  return { text, shownChars: text.length, totalChars };
}

/** Lines holding the query (any case), with their page, at most 25. */
export function search(source: StandardSource, query: string): string {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return 'The query is too short.';
  const hits: string[] = [];
  for (const pg of source.pages) {
    if (pg.needsImageReading) continue;
    for (const line of pg.text.split('\n')) {
      if (line.toLowerCase().includes(q)) hits.push(`${label(pg.page).trim()} ${line.trim()}`.trim());
      if (hits.length >= SEARCH_HITS) return hits.join('\n');
    }
  }
  return hits.length ? hits.join('\n') : `No line holds "${query}".`;
}

const NAME_FILLER = new Set(['fee', 'fees', 'charge', 'charges', 'the', 'and', 'for', 'per', 'each']);
export const NAME_SHARE = 0.5; // share of the fee name's telling words the quote must hold

/** Knox's own rule on top of the quote check: a quote that holds less than half of the fee
 * name's telling words is only the tail of a row ("$30.00/Item (each"), so it is sent back to be
 * quoted from the fee's name. A name with no telling word passes. */
export function namePart(feeName: string, quote: string): string | null {
  const q = quote.toLowerCase().replace(/\s+/g, ' ');
  const wanted = (feeName.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => !NAME_FILLER.has(w));
  if (!wanted.length) return null;
  const share = wanted.filter((w) => q.includes(w)).length / wanted.length;
  return share < NAME_SHARE ? 'the quote holds less than half of the fee name; quote the row from the start of the fee\'s name through its price' : null;
}

/** The quote check, with one help: when the quote is on another page than the one claimed, the
 * page is set from where the quote is, since the page is a fact of the text, not of the reading. */
export function check(record: FeeRecord, source: StandardSource): { record: FeeRecord; result: CheckResult } {
  const out = placedCheck(record, source);
  const tail = namePart(record.feeName, record.quote);
  if (!tail) return out;
  return { record: out.record, result: { ...out.result, ok: false, problems: [...out.result.problems, tail] } };
}

function placedCheck(record: FeeRecord, source: StandardSource): { record: FeeRecord; result: CheckResult } {
  let result = checkFee(record, source);
  if (!result.ok && result.page !== record.page && result.problems.some((p) => p.startsWith('the quote is not on'))) {
    const moved = { ...record, page: result.page };
    const again = checkFee(moved, source);
    if (again.ok || again.problems.length < result.problems.length) return { record: moved, result: again };
  }
  return { record, result };
}
