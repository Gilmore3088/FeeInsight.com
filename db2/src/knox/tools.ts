// Knox's tools, all plain code: pick the parts of a document that mention a fee family,
// search the document for more, and run the quote check on what Knox hands in.

import { isReadable, type StandardSource } from '../rosetta/convert.ts';
import { checkFee, type CheckResult } from '../fees/quote-check.ts';
import type { FeeRecord } from '../fees/record.ts';
import type { Family } from '../fees/families.ts';

// Words that point at each family's lines. Generic, never bank-specific.
export const FAMILY_WORDS: Record<Family, RegExp> = {
  // A tier row ("$10.01 - $20.00: $10.00 fee") prints only the overdrawn amount and the fee.
  overdraft: /overdr|overdraw|courtesy|bounce|paid item|negative balance|\$[\d,.]+\s*(-|to)\s*\$[\d,.]+\s*:/i,
  nsf: /insufficient|non-?sufficient|\bnsf\b|returned|return(ed)? item|unpaid/i,
  od_transfer: /overdr.*transfer|transfer.*overdr|\bsweep|(overdraft|od|courtesy) protection|protection transfer/i,
  monthly_maintenance: /maintenance|monthly|service charge|service fee|account fee|per statement|statement cycle/i,
  minimum_balance: /minimum|below min|low balance|balance falls/i,
  dormant: /dormant|inactiv|abandon|escheat|unclaimed/i,
  // A club account (holiday, Christmas, vacation) charges for a withdrawal before it matures.
  early_closure: /(account|early)\s+(clos|termin)|clos(ed|ing|ure|e)\b.{0,40}\b(within|days|months|early|opening)\b|within \d+ (days|months)|\bearly\b|cancel|club\b.{0,30}withdraw/i,
  paper_statement: /(paper|mailed|printed|e-?|electronic|online|interim|duplicate|extra|special|additional)\s*(bank\s+)?statements?|statements?\s*(fee|of account|copy|copies|by mail|mailed|printout|request)/i,
  stop_payment: /stop[- ]?pay|stop (order|request|item|check|draft|ach)|stops?\b.{0,20}(check|item|ach|draft|renew)/i,
  atm: /\batm\b|inquir|foreign atm|non-?network|surcharge/i,
  wire: /\bwires?\b|wire transfer/i,
  official_check: /cashier|official check|teller check|bank check|money order/i,
  counter_check: /counter check|temporary check|starter check|check (order|printing)|checks? \(per/i,
  card_replacement: /cards?\b.{0,40}(replac|reissu|rush|expedit|instant|emboss|lost|stolen|issue)|(replac|reissu|rush|expedit|instant|lost|stolen)\w{0,20}.{0,40}cards?\b|\bpin\b|\brush\b|expedit/i,
  foreign_transaction: /foreign|international|currency|cross-?border/i,
  deposited_item_return: /deposit(ed)? item|returned deposit|charge-?back|cashed item/i,
  research_copy: /research|copy|copies|photocop|image|print ?out|fax|verification|confirmation|reconcil|returned mail|address|account history|\bpages?\b/i,
  // A box size: "3 x 5", "3\" x 10\"", "3×5", "03″x05″".
  safe_deposit_box: /safe deposit|\bbox\b|drill|\b\d{1,3}\s*["”'’″]?\s*[x×]\s*\d{1,3}/i,
  check_cashing: /check cashing|cash(ing)? (a )?check/i,
  legal_process: /levy|levies|garnish|subpoena|summons|legal|attachment|lien/i,
  notary: /notar/i,
  bill_pay: /bill pay|bill payment|billpay/i,
  coin_counting: /coin|currency (count|order)/i,
  ira: /\biras?\b|retirement/i,
  ach: /\bach\b|automated clearing|\beft\b|external (account )?transfers?|bank-to-bank|(same|next)[- ]day (ach|processing|transfer|payment)/i,
  // Night depository bags are often printed under a heading, one size a line ("Zipper Bag | $5").
  night_deposit: /night ?(deposit|depository|drop)|depository|\bbags?\b/i,
  gift_card: /\bgift\b|prepaid|travel (money )?cards?|\breload/i,
  courier: /courier|overnight|express mail|fed ?ex|\bups\b|shipping|\bdeliver(y|ies)\b|postage/i,
  mobile_deposit: /mobile (check )?deposit|remote deposit|digital deposit|\be-?deposit|deposit capture|mobile banking/i,
};
const ANY_FAMILY = new RegExp(Object.values(FAMILY_WORDS).map((r) => r.source).join('|'), 'i');

/** The families whose words a line holds. */
export function familiesIn(line: string): Family[] {
  return (Object.keys(FAMILY_WORDS) as Family[]).filter((f) => FAMILY_WORDS[f].test(line));
}
const CONTEXT_LINES = 2; // lines with words either side of a family line; blank lines do not count
export const EXCERPT_LIMIT = 60_000; // characters sent in the first message
const SEARCH_HITS = 25;
const PRICE = /\$\s*\d|\d\s*%|\bfree\b|no (fee|charge)/i;

// A page read from a scan says so, so Knox knows its figures came from OCR.
const label = (page: number | null, scan = false) => (page == null ? '' : `[page ${page}${scan ? ', scanned, read by OCR' : ''}]\n`);

const TABLE_ROW = /\S\s*\|\s*\S/;
export const TABLE_ROWS = 40; // rows of one table kept either side of a family row

/** The lines of one page to show: each line with a family word, and the CONTEXT_LINES lines with
 * words either side of it. Blank lines are kept between the lines shown but never use up the
 * context, so a fee laid out as "name, blank, label, blank, price" keeps its price. A family line
 * that is a table row ("Stop Payment | $25 | $25") keeps the rest of its table, up to TABLE_ROWS
 * rows either side: a table under one fee heading lists its accounts or sizes in rows that never
 * repeat the fee's words ("Teen Checking | FREE | FREE"). */
export function pickLines(lines: string[]): number[] {
  const keep = new Set<number>();
  lines.forEach((l, i) => {
    if (!ANY_FAMILY.test(l)) return;
    keep.add(i);
    for (const step of [-1, 1]) {
      for (let j = i + step, n = 0; j >= 0 && j < lines.length && n < CONTEXT_LINES; j += step) {
        keep.add(j);
        if (lines[j].trim()) n++;
      }
      if (!TABLE_ROW.test(l)) continue;
      for (let j = i + step, n = 0; j >= 0 && j < lines.length && n < TABLE_ROWS && TABLE_ROW.test(lines[j]); j += step, n++) keep.add(j);
    }
  });
  return [...keep].sort((a, b) => a - b);
}

interface Block { page: number | null; scan: boolean; order: number; text: string; prices: number }

/** The parts of the document that mention a fee family, with their context lines, under page
 * labels. When they hold more than the limit, the parts with the most priced lines (a price, a
 * percent, "free" or "no fee") are shown first, in document order, so a long document's fee table
 * is not cut off by the pages of prose before it. Knox can search for the rest. */
export function excerpt(source: StandardSource, limit = EXCERPT_LIMIT): { text: string; shownChars: number; totalChars: number } {
  const totalChars = source.pages.reduce((n, p) => n + p.text.length, 0);
  const blocks: Block[] = [];
  for (const pg of source.pages) {
    if (!isReadable(pg)) continue; // its text is not trusted; the quote check would refuse it
    const lines = pg.text.split('\n');
    let run: number[] = [];
    const flush = () => {
      if (run.length) blocks.push({ page: pg.page, scan: pg.method === 'ocr_tesseract', order: blocks.length, text: run.map((i) => lines[i]).join('\n'), prices: run.filter((i) => PRICE.test(lines[i])).length });
      run = [];
    };
    for (const i of pickLines(lines)) {
      if (run.length && i !== run[run.length - 1] + 1) flush();
      run.push(i);
    }
    flush();
  }
  // What a part costs in the message: its text, its page label and the separators around it.
  const cost = (b: Block) => b.text.length + label(b.page, b.scan).length + 6;
  let shown = blocks;
  if (blocks.reduce((n, b) => n + cost(b), 0) > limit) {
    const chosen: Block[] = [];
    let used = 0;
    for (const b of [...blocks].sort((x, y) => y.prices / y.text.length - x.prices / x.text.length || x.order - y.order)) {
      const room = limit - used - (cost(b) - b.text.length);
      if (room <= 0) break;
      if (b.text.length <= room) { chosen.push(b); used += cost(b); continue; }
      chosen.push({ ...b, text: b.text.slice(0, room) }); // a part too big for the room is cut to fit, never skipped
      break;
    }
    shown = chosen.sort((x, y) => x.order - y.order);
  }
  const parts: string[] = [];
  shown.forEach((b, i) => {
    const samePage = i > 0 && shown[i - 1].page === b.page;
    parts.push(samePage ? `...\n${b.text}` : `${label(b.page, b.scan)}${b.text}`);
  });
  const text = parts.join('\n').replace(/\n(?=\[page )/g, '\n\n').slice(0, limit);
  return { text, shownChars: text.length, totalChars };
}

/** Lines holding the query (any case), with their page, at most 25. */
export function search(source: StandardSource, query: string): string {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return 'The query is too short.';
  const hits: string[] = [];
  for (const pg of source.pages) {
    if (!isReadable(pg)) continue;
    for (const line of pg.text.split('\n')) {
      if (line.toLowerCase().includes(q)) hits.push(`${label(pg.page, pg.method === 'ocr_tesseract').trim()} ${line.trim()}`.trim());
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
