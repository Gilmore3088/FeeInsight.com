import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { convertSource, isReadable, type StandardPage, type StandardSource } from './convert.ts';
import {
  buildText, hocrCharConf, parseTsv, readingFromOutput, MAX_OCR_PAGES, MIN_FIGURE_CONFIDENCE, MIN_PAGE_CONFIDENCE,
} from './ocr.ts';
import { execFileSync } from 'node:child_process';
import { makePdf } from './fixtures/make-pdf.ts';
import { makeImagePdf } from './fixtures/make-image-pdf.ts';
import { checkFee, scanProblems } from '../fees/quote-check.ts';
import type { FeeRecord } from '../fees/record.ts';
import { excerpt, search } from '../knox/tools.ts';
import { search as darwinSearch, context } from '../darwin/tools.ts';
import { unquotedLines } from '../knox/second-look.ts';

const tmp = mkdtempSync(join(tmpdir(), 'rosetta-ocr-test-'));
const cacheDir = join(tmp, 'cache');
const write = (name: string, body: Buffer) => { const p = join(tmp, name); writeFileSync(p, body); return p; };

// A synthetic fee schedule, drawn as a picture with no text layer: a scanned page.
const textPdf = write('fees.pdf', makePdf([[
  { x: 72, y: 740, text: 'SCHEDULE OF FEES' },
  { x: 72, y: 700, text: 'Stop payment order' }, { x: 400, y: 700, text: '$30.00' },
  { x: 72, y: 680, text: 'Overdraft fee per item' }, { x: 400, y: 680, text: '$35.00' },
  { x: 72, y: 660, text: 'Monthly maintenance fee' }, { x: 400, y: 660, text: '$12.00' },
  { x: 72, y: 640, text: 'Foreign transaction fee' }, { x: 400, y: 640, text: '1.00%' },
]]));
const scanPath = write('scan.pdf', makeImagePdf(textPdf, 200));
const scan = convertSource({ filePath: scanPath, format: 'image_pdf', sourceDocumentId: 9, ocr: { cacheDir } });
const page = scan.pages[0];

test('should_read_a_scanned_page_with_tesseract_and_keep_the_record_shape', () => {
  assert.equal(scan.notConverted, undefined);
  assert.equal(scan.pages.length, 1);
  assert.equal(page.page, 1);
  assert.equal(page.method, 'ocr_tesseract');
  assert.equal(page.needsImageReading, true); // the mark stays: the page was a scan
  assert.ok(isReadable(page));
  assert.equal(scan.textChars, page.text.length);
  assert.ok(page.confidence! >= MIN_PAGE_CONFIDENCE, `confidence ${page.confidence}`);
  assert.equal(page.lowConfidence, false);
});

test('should_keep_a_table_row_on_one_line_with_its_price', () => {
  assert.match(page.text, /^Stop payment order\s+\$30\.00$/m);
  assert.match(page.text, /^Overdraft fee per item\s+\$35\.00$/m);
  assert.match(page.text, /^Foreign transaction fee\s+1\.00%$/m);
  assert.match(page.checkText!, /\$12\.00/); // the second reading, at another resolution
});

test('should_reuse_the_cached_reading_on_a_rerun', () => {
  const files = readdirSync(cacheDir).filter((f) => f.endsWith('.json'));
  assert.equal(files.length, 1);
  const cached = join(cacheDir, files[0]);
  const saved = JSON.parse(readFileSync(cached, 'utf8'));
  writeFileSync(cached, JSON.stringify({ ...saved, text: 'FROM THE CACHE' }));
  const again = convertSource({ filePath: scanPath, format: 'image_pdf', ocr: { cacheDir } });
  assert.equal(again.pages[0].text, 'FROM THE CACHE'); // tesseract was not run again
  writeFileSync(cached, JSON.stringify(saved));
});

test('should_record_a_missing_tesseract_as_not_converted_with_the_reason', () => {
  const r = convertSource({ filePath: scanPath, format: 'image_pdf', ocr: { cacheDir: join(tmp, 'none'), tools: { tesseract: join(tmp, 'no-such-tesseract') } } });
  assert.match(r.notConverted!, /no page could be read: tesseract is not installed/);
  assert.equal(r.pages[0].method, 'none');
  assert.match(r.pages[0].imageReadingError!, /tesseract is not installed/);
  // A text PDF keeps its good pages; only the marked page says it was not read.
  const mixed = write('mixed.pdf', makePdf([[{ x: 72, y: 700, text: 'Wire transfer outgoing fee is twenty five dollars' }], [{ x: 300, y: 40, text: '2' }]]));
  const t = convertSource({ filePath: mixed, format: 'text_pdf', ocr: { cacheDir: join(tmp, 'none'), tools: { tesseract: join(tmp, 'no-such-tesseract') } } });
  assert.equal(t.notConverted, undefined);
  assert.equal(t.pages[0].method, 'pdf_text');
  assert.match(t.pages[1].imageReadingError!, /tesseract is not installed/);
  assert.equal(isReadable(t.pages[1]), false);
});

test('should_stop_reading_images_past_the_page_budget_and_say_so', () => {
  const many = write('many.pdf', makePdf(Array.from({ length: MAX_OCR_PAGES + 1 }, () => [{ x: 300, y: 40, text: '1' }])));
  const r = convertSource({ filePath: many, format: 'image_pdf', ocr: { cacheDir: join(tmp, 'none'), tools: { tesseract: join(tmp, 'no-such-tesseract') } } });
  assert.match(r.pages[MAX_OCR_PAGES].imageReadingError!, new RegExp(`budget of ${MAX_OCR_PAGES} pages`));
  assert.match(r.pages[0].imageReadingError!, /not installed/);
});

test('should_exit_non_zero_from_the_command_line_when_a_page_was_not_read', () => {
  const cli = join(import.meta.dirname, 'convert-cli.ts');
  const bad = write('bad.png', Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
  assert.throws(() => execFileSync(process.execPath, [cli, bad, 'image'], { stdio: 'pipe' }),
    (e: any) => e.status === 1 && /not converted: no page could be read/.test(String(e.stderr)));
});

const tsvRow = (block: number, line: number, left: number, top: number, conf: number, text: string) =>
  ['5', '1', block, 1, line, 1, left, top, text.length * 10, 20, conf, text].join('\t');
const header = 'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext';
// Tesseract put the names and the prices in two blocks; the rows sit at the same height.
const tsv = [header, tsvRow(1, 1, 10, 100, 96, 'Wire'), tsvRow(1, 1, 60, 101, 95, 'fee'), tsvRow(1, 2, 10, 140, 94, 'Copy'),
  tsvRow(2, 1, 400, 102, 91, '$25.00'), tsvRow(2, 2, 400, 139, 40, '$5.00'), ['4', '1', 2, 1, 2, 0, 400, 139, 50, 20, -1, ''].join('\t')].join('\n');

// hOCR for two of those words: "$25.00" with every character sure, "$5.00" with an unsure 5.
const cinfo = (ch: string, conf: number) => `<span class='ocrx_cinfo' title='x_bboxes 0 0 1 1; x_conf ${conf}'>${ch}</span>`;
const hocr = `<span class='ocrx_word' id='word_1_4' title='bbox 400 102 460 122; x_wconf 91'>${['$', '2', '5', '.', '0', '0'].map((c) => cinfo(c, 99.2)).join('')}</span>
<span class='ocrx_word' id='word_1_5' title='bbox 400 139 450 159; x_wconf 40'>${cinfo('$', 99)}${cinfo('5', 61.5)}${cinfo('.', 98)}${cinfo('0', 99)}${cinfo('0', 99)}</span>`;

test('should_rebuild_rows_by_position_and_keep_tesseract_order_as_the_second_text', () => {
  const words = parseTsv(tsv);
  assert.equal(words.length, 5);
  const { text, altText } = buildText(words);
  assert.equal(text, 'Wire fee   $25.00\nCopy   $5.00');
  assert.equal(altText, 'Wire fee\nCopy\n$25.00\n$5.00');
  const r = readingFromOutput(tsv, hocr, tsv);
  assert.equal(r.confidence, 83.2); // mean of 96, 95, 94, 91, 40
  assert.equal(readingFromOutput(header, '', header).confidence, null);
});

test('should_keep_each_figure_with_its_line_and_its_least_sure_price_character', () => {
  const r = readingFromOutput(tsv, hocr, tsv);
  assert.deepEqual(r.figures, [
    { line: 0, word: '$25.00', wordConf: 91, charConf: 99.2 },
    { line: 1, word: '$5.00', wordConf: 40, charConf: 61.5 },
  ]);
  assert.deepEqual(hocrCharConf(hocr), new Map([['400,102', 99.2], ['400,139', 61.5]]));
  assert.ok(page.figures!.some((f) => f.word === '$30.00' && f.charConf! >= MIN_FIGURE_CONFIDENCE));
});

// ---- the guard in the quote check -------------------------------------------------------------

const sure = (line: number, word: string, charConf = 99) => ({ line, word, wordConf: 95, charConf });
const ocrPage = (over: Partial<StandardPage>): StandardSource => ({
  sourceDocumentId: 1, format: 'image_pdf', fileSha256: 'x', converterVersion: 'v', needsImageReading: true, textChars: 0,
  pages: [{ page: 1, method: 'ocr_tesseract', text: 'Stop payment order $30.00', altText: '', needsImageReading: true,
    confidence: 95, lowConfidence: false, checkText: 'Stop payment order $30.00', figures: [sure(0, '$30.00')], ...over }],
});
const says = (problems: string[], part: string) => problems.some((p) => p.includes(part));
const fee: FeeRecord = {
  institutionId: 1, sourceDocumentId: 1, page: 1, quote: 'Stop payment order $30.00', feeName: 'Stop payment order',
  category: null, priceKind: 'flat', amountUsd: 30, amountMaxUsd: null, ratePct: null, unit: 'per_item',
  conditions: null, product: null, audience: 'consumer', documentDate: null, readAt: '2026-11-12T10:00:00Z',
  runId: 'run-1', status: 'read', withdrawalReason: null, quoteCheckedAt: null, quoteCheckVersion: null,
};

test('should_keep_a_fee_from_a_scanned_page_when_both_readings_agree', () => {
  const r = checkFee(fee, ocrPage({}));
  assert.deepEqual(r.problems, []);
  assert.equal(r.ok, true);
});

// The reviewer's cases (#3059): each must be refused.
test('should_refuse_a_misread_price_when_the_second_reading_has_it_only_on_another_line', () => {
  const misread = { ...fee, quote: 'Stop payment order $38.00', amountUsd: 38 };
  const r = checkFee(misread, ocrPage({
    text: 'Stop payment order $38.00\nWire transfer $38.00', checkText: 'Stop payment order $30.00\nWire transfer $38.00',
    figures: [sure(0, '$38.00'), sure(1, '$38.00')],
  }));
  assert.equal(r.ok, false);
  assert.ok(says(r.problems, 'not in the second reading'), r.problems.join('; '));
});

test('should_refuse_a_misread_percent_when_the_second_reading_differs_on_that_line', () => {
  const coin = { ...fee, quote: 'Coin counting 15%', feeName: 'Coin counting', priceKind: 'rate' as const, amountUsd: null, ratePct: 15 };
  const r = checkFee(coin, ocrPage({
    text: 'Coin counting 15%\nLate payment 15%', checkText: 'Coin counting 1.5%\nLate payment 15%',
    figures: [sure(0, '15%'), sure(1, '15%')],
  }));
  assert.equal(r.ok, false);
  assert.ok(says(r.problems, 'not in the second reading'), r.problems.join('; '));
});

test('should_refuse_a_misread_in_both_readings_when_its_characters_were_unsure', () => {
  const misread = { ...fee, quote: 'Stop payment order $38.00', amountUsd: 38 };
  const both = { text: 'Stop payment order $38.00', checkText: 'Stop payment order $38.00' };
  const r = checkFee(misread, ocrPage({ ...both, figures: [sure(0, '$38.00', MIN_FIGURE_CONFIDENCE - 0.1)] }));
  assert.equal(r.ok, false);
  assert.ok(says(r.problems, 'was read from the scan with confidence'), r.problems.join('; '));
  // No character confidence known: refused too.
  assert.equal(checkFee(misread, ocrPage({ ...both, figures: [{ line: 0, word: '$38.00', wordConf: 95, charConf: null }] })).ok, false);
  // An unsure figure on another line of the page does not count against this quote.
  const other = ocrPage({ text: 'Stop payment order $30.00\nWire $30.00', figures: [sure(0, '$30.00'), sure(1, '$30.00', 50)] });
  assert.equal(checkFee(fee, other).ok, true);
  // A quoted figure with no confidence recorded on the quote's lines is refused: figures missing,
  // empty, on another line only, or a word that holds a different figure.
  for (const figures of [undefined, [], [sure(1, '$30.00')], [sure(0, '$3.00')]]) {
    const r = checkFee(fee, ocrPage({ text: 'Stop payment order $30.00\nWire $30.00', figures }));
    assert.equal(r.ok, false, JSON.stringify(figures));
    assert.ok(says(r.problems, '$30.00 has no character confidence recorded'), r.problems.join('; '));
  }
  // Read the same way in both and sure of every character: the check cannot see it. Hamilton
  // holds it as ocr_unconfirmed until a person confirms it (src/hamilton/hamilton.test.ts).
  assert.equal(checkFee(misread, ocrPage({ ...both, figures: [sure(0, '$38.00')] })).ok, true);
});

test('should_refuse_every_price_on_a_page_read_with_low_confidence', () => {
  const r = checkFee(fee, ocrPage({ confidence: MIN_PAGE_CONFIDENCE - 1, lowConfidence: true }));
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => p.includes('low confidence')));
  assert.equal(checkFee(fee, ocrPage({ confidence: null })).ok, false);
});

test('should_still_refuse_a_marked_page_that_was_not_read_from_its_image', () => {
  const r = checkFee(fee, ocrPage({ method: 'pdf_text' }));
  assert.ok(r.problems.some((p) => p.includes('marked for image reading')));
  assert.deepEqual(scanProblems({ page: 1, method: 'pdf_text', text: '', needsImageReading: false }, 'x $1.00'), []);
});

test('should_show_knox_and_darwin_a_scanned_page_labelled_as_read_by_ocr', () => {
  const src = ocrPage({ text: 'Overdraft fee per item $35.00' });
  assert.match(excerpt(src).text, /\[page 1, scanned, read by OCR\]\nOverdraft fee per item \$35\.00/);
  assert.match(search(src, 'overdraft'), /\[page 1, scanned, read by OCR\] Overdraft fee/);
  assert.match(search(ocrPage({ method: 'none', text: 'Overdraft fee $35.00' }), 'overdraft'), /No line holds/);
  assert.match(darwinSearch(src, 'overdraft'), /\[page 1, scanned, read by OCR\] Overdraft fee/);
  assert.match(unquotedLines(src, []), /^\[page 1, scanned, read by OCR\]\nOverdraft fee per item \$35\.00/);
  assert.equal(unquotedLines(ocrPage({ method: 'none', text: 'Overdraft fee $35.00' }), []), '');
  assert.match(context(src, 'Overdraft fee per item $35.00', 1), /^\[page 1, scanned, read by OCR\]\n> Overdraft/);
});
