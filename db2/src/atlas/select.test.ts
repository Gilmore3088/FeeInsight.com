import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { StandardSource } from '../rosetta/convert.ts';
import { chooseFiles, holdsPrice, skipCounts, squashed, type StoredFile } from './select.ts';

function source(pages: string[], o: { image?: boolean; alt?: string[] } = {}): StandardSource {
  return {
    sourceDocumentId: null, format: 'text_pdf', fileSha256: 'x', converterVersion: 'test',
    pages: pages.map((text, i) => ({
      page: i + 1, method: 'pdf_text', text, altText: o.alt?.[i], needsImageReading: !!o.image && i === 0,
    })),
    needsImageReading: !!o.image, textChars: pages.reduce((n, t) => n + t.length, 0),
  };
}
const file = (textId: number, pages: string[], role = 'supporting', institutionId = 1,
  o: { image?: boolean; alt?: string[] } = {}): StoredFile => ({ textId, institutionId, role, source: source(pages, o) });

const SCHEDULE = ['Fee Schedule\nStop payment $30.00\nWire transfer out $25.00', 'Notary: no charge'];

test('should_read_every_file_when_none_is_repeated_and_each_holds_a_price', () => {
  const files = [file(1, SCHEDULE, 'primary'), file(2, ['Overdraft fee $35.00 per item'])];
  const r = chooseFiles(files);
  assert.deepEqual(r.read.map((f) => f.textId), [1, 2]);
  assert.deepEqual(r.skipped, []);
});

test('should_skip_a_file_with_no_price_and_say_why', () => {
  const r = chooseFiles([file(1, SCHEDULE, 'primary'), file(2, ['Open an account online today.'])]);
  assert.deepEqual(r.read.map((f) => f.textId), [1]);
  assert.equal(r.skipped[0].reason, 'no_price');
  assert.equal(r.skipped[0].readInstead, null);
  assert.equal(r.skipped[0].chars, 'Open an account online today.'.length);
});

test('should_count_a_percentage_or_a_written_no_charge_price_as_a_price', () => {
  assert.ok(holdsPrice(source(['Foreign transaction fee: 1% of the amount'])));
  assert.ok(holdsPrice(source(['Foreign transaction fee: 3 percent'])));
  assert.ok(holdsPrice(source(['Cashier checks are free for members'])));
  assert.ok(holdsPrice(source(['Coin counting: No Charge'])));
  assert.ok(holdsPrice(source(['ATM fee $.50'])));
  assert.ok(holdsPrice(source([''], { alt: ['Wire $15'] })), 'the second reading counts too');
  assert.ok(!holdsPrice(source(['Visit a branch near you. Call 1-800-555-0100.'])));
});

test('should_keep_the_primary_schedule_even_when_it_has_no_price_or_is_inside_another_file', () => {
  const booklet = file(2, ['Disclosures\n', ...SCHEDULE, 'More terms $1.00']);
  const r = chooseFiles([file(1, SCHEDULE, 'primary'), booklet, file(3, ['Fees are on request'], 'primary', 2)]);
  assert.deepEqual(r.read.map((f) => f.textId), [1, 2, 3]);
  assert.deepEqual(r.skipped, []);
});

test('should_skip_a_file_with_the_same_text_and_read_one_copy', () => {
  // The same words, spaced and cased differently, as a web page and its print view.
  const r = chooseFiles([file(5, ['Wire Transfer  $25.00']), file(4, ['wire transfer\n$25.00'])]);
  assert.deepEqual(r.read.map((f) => f.textId), [4], 'the lower id is read on a tie');
  assert.deepEqual([r.skipped[0].textId, r.skipped[0].reason, r.skipped[0].readInstead], [5, 'same_text', 4]);
});

test('should_skip_a_file_wholly_inside_a_longer_file_and_read_the_longer_one', () => {
  const r = chooseFiles([file(1, ['Stop payment $30.00']), file(2, SCHEDULE)]);
  assert.deepEqual(r.read.map((f) => f.textId), [2]);
  assert.deepEqual([r.skipped[0].textId, r.skipped[0].reason, r.skipped[0].readInstead], [1, 'contained', 2]);
});

test('should_not_skip_a_file_that_adds_even_one_line', () => {
  const r = chooseFiles([file(1, ['Stop payment $30.00\nCounter check $2.00']), file(2, SCHEDULE)]);
  assert.equal(r.read.length, 2);
});

test('should_never_compare_files_of_two_institutions', () => {
  const r = chooseFiles([file(1, SCHEDULE, 'supporting', 1), file(2, SCHEDULE, 'supporting', 2)]);
  assert.equal(r.read.length, 2);
});

test('should_always_read_a_file_whose_text_is_incomplete', () => {
  // A page still needs image reading: its text says nothing about what the picture holds.
  const scanned = file(2, ['', 'Stop payment $30.00'], 'supporting', 1, { image: true });
  const blank = file(3, ['Welcome'], 'supporting', 1, { image: true });
  const r = chooseFiles([file(1, SCHEDULE, 'primary'), scanned, blank]);
  assert.deepEqual(r.read.map((f) => f.textId), [1, 2, 3]);
});

test('should_count_skipped_files_by_reason', () => {
  const r = chooseFiles([
    file(1, SCHEDULE, 'primary'), file(2, ['No price here']), file(3, ['Stop payment $30.00']),
  ]);
  assert.deepEqual(skipCounts(r.skipped), {
    filesSkipped: 2, skipped_no_price: 1, skipped_same_text: 0, skipped_contained: 1,
    skippedChars: 'No price here'.length + 'Stop payment $30.00'.length,
  });
  assert.equal(squashed(' A  b’c '), "ab'c");
});
