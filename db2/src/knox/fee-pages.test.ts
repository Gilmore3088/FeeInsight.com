import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createModelClient, InMemoryLedger, type Transport, type TransportRequest } from '../model/wrapper.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import type { StandardSource } from '../rosetta/convert.ts';
import { readDocument } from './read.ts';
import { check, excerpt } from './tools.ts';
import {
  FEE_PAGES_VERSION, isHeading, isPriceLine, NO_PRICES_NOTE, NO_READABLE_PAGE_NOTE, selectFeePages, SHORT_DOC_CHARS, skipMarker, trimPage,
} from './fee-pages.ts';
import { figuresIn, FREE_PHRASE } from '../fees/quote-check.ts';
import { normalizeText } from '../rosetta/normalize.ts';
import type { FeeRecord } from '../fees/record.ts';

const T0 = new Date('2026-11-30T00:00:00Z');
// Prose long enough that a document holding it is not "short".
const prose = (n: number, word = 'agreement') =>
  Array.from({ length: n }, (_, i) => `Section ${i}: this ${word} governs your account and the rights of each party under it.`);
const longDoc = (...parts: string[][]) => parts.flat().join('\n');

function client(replies: string[]) {
  const requests: TransportRequest[] = [];
  const transport: Transport = async (r) => {
    requests.push(r);
    return { text: replies[Math.min(requests.length - 1, replies.length - 1)], usage: { inputTokens: 1000, outputTokens: 100 } };
  };
  const c = createModelClient({ transport, prices: { m: { inputPerMillion: 2, outputPerMillion: 10 } }, capUsd: 400, pauseAtUsd: 200, ledger: new InMemoryLedger(), now: () => T0 });
  return { c, requests };
}
const input = (c: ReturnType<typeof client>['c'], source: StandardSource, feePages?: boolean) =>
  ({ client: c, model: 'm', runId: 'r', institutionId: 100, sourceDocumentId: source.sourceDocumentId!, source, now: () => T0, feePages });

test('should_count_dollars_percents_free_entries_and_varies_as_prices', () => {
  for (const l of ['Stop payment $30.00', 'Foreign transaction 3% of the amount', 'Coin counting 5 percent',
    'Teen Checking | FREE', 'Paper statement No charge', 'Fee waived with e-statements', 'Wire research | varies',
    'Copies at cost', 'Returned item 25.00', 'Stop payment S30.00', 'Notary | N/C']) assert.ok(isPriceLine(l), l);
  // A toll-free number counts too (the quote check's free words): showing a line too many is safe.
  for (const l of ['Section 4.2 of this agreement', 'Dated 12/31/2026', 'within 30 days of the statement'])
    assert.ok(!isPriceLine(l), l);
});

test('should_count_every_price_form_the_quote_check_accepts_as_a_priced_line', () => {
  // Money, percents and cents as the quote check reads them, and every one of its free words.
  const money = ['Stop payment $30', 'Wire $1,500.00', 'Returned item 30.00', 'Statement copy .25 each', 'Coin counting 10¢ per roll',
    'Paper statement fee 50 cents per statement', 'Foreign transaction 1.5%', 'Coin counting 3 percent'];
  for (const l of money) {
    const f = figuresIn(l);
    assert.ok(f.money.length + f.percents.length > 0, `the quote check reads a price in: ${l}`);
    assert.ok(isPriceLine(l), l);
  }
  const free = ['Teen Checking free', 'Notary no charge', 'Online banking no fee', 'Notary N/C', 'Fee waived',
    'Online banking: Included', 'Coin wrappers complimentary', 'Monthly fee: None'];
  for (const l of free) {
    assert.ok(FREE_PHRASE.test(normalizeText(l)), `the quote check reads a free entry in: ${l}`);
    assert.ok(isPriceLine(l), l);
  }
});

test('should_keep_a_coin_services_block_of_cents_and_included_lines_between_prose_gaps', () => {
  const block = ['COIN SERVICES', 'Coin counting for members', '10¢ per roll', 'Coin wrappers: Included',
    'Paper statement fee 50 cents per statement', 'Online banking: Included'];
  const text = longDoc(prose(40), [''], block, [''], prose(40)); // about 7,000 characters
  assert.ok(text.length > 6_500 && text.length > SHORT_DOC_CHARS);
  const sel = selectFeePages(storedTextSource(11, text, null));
  assert.ok(sel.trimmed);
  const shown = sel.source.pages[0].text;
  for (const l of ['10¢ per roll', 'Coin wrappers: Included', 'Paper statement fee 50 cents per statement', 'Online banking: Included'])
    assert.ok(shown.includes(l), l);
  assert.ok(shown.includes('Coin counting for members'));
  assert.match(shown, /lines skipped/);
});

test('should_not_skip_a_document_whose_only_prices_are_cents_and_included', async () => {
  const s = storedTextSource(12, 'ACCOUNT SERVICES\nCoin counting 10¢ per roll\nOnline banking: Included\nPaper statement: 50 cents', null);
  const sel = selectFeePages(s);
  assert.equal(sel.pricedLines, 3);
  const { c, requests } = client(['{"action":"submit","fees":[]}']);
  const r = await readDocument(input(c, s));
  assert.equal(r.notReadNoPrices, false);
  assert.ok(requests.length >= 1);
});

test('should_give_a_document_with_no_readable_page_its_own_note', async () => {
  const s: StandardSource = {
    sourceDocumentId: 13, format: 'image_pdf', fileSha256: 'x', converterVersion: 'c', needsImageReading: true, textChars: 0,
    pages: [{ page: 1, method: 'pdf_text', text: 'Stop payment $30.00', needsImageReading: true }],
  };
  const { c, requests } = client(['{"action":"submit","fees":[]}']);
  const r = await readDocument(input(c, s));
  assert.equal(requests.length, 0);
  assert.equal(r.note, NO_READABLE_PAGE_NOTE);
  assert.equal(r.notReadNoPrices, false);
});

test('should_take_a_short_label_as_a_heading_but_not_a_sentence', () => {
  assert.ok(isHeading('WIRE TRANSFERS'));
  assert.ok(isHeading('Account Services:'));
  assert.ok(!isHeading('This agreement governs your account.'));
  assert.ok(!isHeading('Stop payment $30.00'));
  assert.ok(!isHeading('Domestic, by phone or branch', 'WIRE TRANSFERS'), 'a line under a heading is not one');
  assert.ok(isHeading('Wire Transfers', ''), 'a short label after a blank line is one');
});

test('should_pass_a_short_document_through_unchanged', () => {
  const s = storedTextSource(1, 'Fees\nStop payment $30.00\nWire $25', null);
  const sel = selectFeePages(s);
  assert.equal(sel.trimmed, false);
  assert.equal(sel.source, s);
  assert.ok(s.textChars < SHORT_DOC_CHARS);
});

test('should_keep_windows_around_priced_lines_mark_gaps_and_keep_the_heading_above', () => {
  const text = longDoc(prose(40), ['', 'WIRE TRANSFERS', 'Domestic, by phone or branch', 'Incoming', 'Outgoing', 'Each', '$25.00'], prose(40));
  const t = trimPage(text);
  assert.match(t.text, /^\[\.\.\. \d+ lines skipped \.\.\.\]\n/);
  assert.match(t.text, /WIRE TRANSFERS\nDomestic, by phone or branch\nIncoming\nOutgoing\nEach\n\$25\.00/);
  assert.match(t.text, /\[\.\.\. \d+ lines skipped \.\.\.\]$/);
  assert.ok(t.linesKept < t.linesIn / 4);
  assert.equal(skipMarker(1), '[... 1 line skipped ...]');
});

test('should_keep_a_table_whose_price_sits_on_the_next_line_with_its_name', () => {
  const rows = ['Fee Schedule', 'Stop Payment', '', '$30.00', 'Card Replacement', '', '$10.00'];
  const text = longDoc(prose(60), rows, prose(60));
  const s = storedTextSource(2, text, null);
  const sel = selectFeePages(s);
  assert.ok(sel.trimmed);
  const shown = sel.source.pages.map((p) => p.text).join('\n');
  assert.match(shown, /Fee Schedule\nStop Payment\n\n\$30\.00\nCard Replacement\n\n\$10\.00/);
  assert.ok(shown.length < text.length / 5);
});

test('should_keep_percent_only_rates_and_free_lines', () => {
  const text = longDoc(prose(50), ['International transactions', '1% of the U.S. dollar amount'], prose(50),
    ['Online statements', 'FREE'], prose(50));
  const shown = selectFeePages(storedTextSource(3, text, null)).source.pages[0].text;
  assert.match(shown, /International transactions\n1% of the U\.S\. dollar amount/);
  assert.match(shown, /Online statements\nFREE/);
});

test('should_keep_page_labels_including_ocr_ones_and_leave_out_pages_with_no_price', () => {
  const p1 = prose(60).join('\n');
  const p2 = longDoc(prose(30), ['Stop payment order $30.00'], prose(30));
  const s: StandardSource = {
    sourceDocumentId: 4, format: 'image_pdf', fileSha256: 'x', converterVersion: 'c', needsImageReading: true, textChars: p1.length + p2.length,
    pages: [
      { page: 1, method: 'pdf_text', text: p1, needsImageReading: false },
      { page: 2, method: 'ocr_tesseract', text: p2, needsImageReading: true, confidence: 95, altText: p2, checkText: p2 },
    ],
  };
  const sel = selectFeePages(s);
  assert.deepEqual(sel.source.pages.map((p) => p.page), [2]);
  assert.equal(sel.source.pages[0].method, 'ocr_tesseract');
  assert.equal(sel.source.pages[0].checkText, undefined, 'the shown copy never carries a reading to check against');
  assert.match(excerpt(sel.source).text, /^\[page 2, scanned, read by OCR\]\n[^]*Stop payment order \$30\.00/);
  assert.equal(s.pages[1].checkText, p2, 'the whole source is not changed');
});

test('should_not_call_the_model_for_a_document_with_no_printed_price', async () => {
  const { c, requests } = client(['{"action":"submit","fees":[]}']);
  const s = storedTextSource(5, longDoc(prose(80, 'overdraft agreement')), null);
  const r = await readDocument(input(c, s));
  assert.equal(requests.length, 0);
  assert.equal(r.note, NO_PRICES_NOTE);
  assert.equal(r.costUsd, 0);
  assert.equal(r.notReadNoPrices, true);
  assert.deepEqual(r.selection, { linesIn: 80, linesKept: 80, pricedLines: 0, trimmed: false });
});

test('should_show_the_fee_pages_but_check_quotes_against_the_whole_text', async () => {
  // A quote that runs across a gap marker is refused: the whole text never prints it.
  const text = longDoc(prose(40, 'overdraft'), ['Overdraft Fee $32.00 per item'], prose(40, 'overdraft'), ['NSF Fee $32.00 per item'], prose(40));
  const s = storedTextSource(6, text, null);
  const across = JSON.stringify({ action: 'submit', fees: [
    { family: 'nsf', feeName: 'NSF Fee', quote: 'NSF Fee $32.00 per item', priceKind: 'flat', amountUsd: 32, unit: 'per_item', audience: 'consumer' },
    { family: 'overdraft', feeName: 'Overdraft Fee', quote: `Overdraft Fee $32.00 per item\n${skipMarker(5)}`, priceKind: 'flat', amountUsd: 32, unit: 'per_item', audience: 'consumer' },
  ] });
  const nsfOnly = JSON.stringify({ action: 'submit', fees: [JSON.parse(across).fees[0]] });
  const { c, requests } = client([across, nsfOnly]);
  const r = await readDocument(input(c, s));
  const first = requests[0].messages[0].content as string;
  assert.match(first, /lines skipped/);
  assert.ok(first.length < text.length / 2);
  assert.match(first, /print a price and mention a fee family/);
  assert.ok(r.selection?.trimmed);
  assert.deepEqual(r.fees.map((f) => f.feeName), ['NSF Fee']);
  assert.ok(r.dropped.some((d) => d.feeName === 'Overdraft Fee'), 'a quote holding a skip marker fails against the whole text');
});

test('should_pass_a_real_quote_from_a_skipped_part_since_the_check_reads_the_whole_text', () => {
  const text = longDoc(prose(40), ['Stop payment $30.00'], prose(40));
  const s = storedTextSource(9, text, null);
  const sel = selectFeePages(s);
  const quote = 'Section 2: this agreement governs your account';
  assert.ok(!sel.source.pages[0].text.includes(quote), 'not shown');
  const rec = { quote, page: null, priceKind: 'free', amountUsd: null } as unknown as FeeRecord;
  const r = check({ ...rec, feeName: 'Section', institutionId: 1, sourceDocumentId: 9 } as FeeRecord, s).result;
  assert.ok(!r.problems.some((p) => p.startsWith('the quote is not on')), 'the quote is found in the whole text');
});

test('should_read_the_whole_document_when_fee_pages_are_off', async () => {
  const text = longDoc(prose(40, 'overdraft'), ['Overdraft Fee $32.00 per item'], prose(40, 'overdraft'));
  const { c, requests } = client(['{"action":"submit","fees":[]}']);
  const r = await readDocument(input(c, storedTextSource(10, text, null), false));
  assert.equal(r.selection, null);
  assert.doesNotMatch(requests[0].messages[0].content as string, /lines skipped/);
  assert.equal(FEE_PAGES_VERSION, 'knox-fee-pages-2');
});
