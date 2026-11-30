// Knox's second look and whole-table picking: plain code that finds the priced lines no kept
// quote covers. No model call.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { coveredMask, hasUnquotedPrice, secondLookMessage, unquotedLines } from './second-look.ts';
import { excerpt, pickLines } from './tools.ts';

const SCHEDULE = [
  'Schedule of Fees',
  'Stop Payments, each......... $35',
  'Wire transfer incoming $15.00, outgoing $25.00',
  'Notary service FREE',
  'Our branches are open Monday to Friday',
].join('\n');

test('should_show_only_the_priced_family_lines_no_kept_quote_covers', () => {
  const src = storedTextSource(1, SCHEDULE, null);
  const shown = unquotedLines(src, ['Stop Payments, each......... $35', 'Notary service FREE']);
  assert.match(shown, /Wire transfer incoming \$15\.00, outgoing \$25\.00/);
  assert.doesNotMatch(shown, /Stop Payments/);
  assert.doesNotMatch(shown, /Notary/);
  assert.doesNotMatch(shown, /branches/, 'a line with no price is never shown');
  assert.equal(unquotedLines(src, SCHEDULE.split('\n')), '', 'nothing to show when every price is quoted');
});

test('should_show_a_line_again_when_a_quote_covers_only_one_of_its_prices', () => {
  const src = storedTextSource(2, SCHEDULE, null);
  const shown = unquotedLines(src, ['Wire transfer incoming $15.00', 'Stop Payments, each......... $35', 'Notary service FREE']);
  assert.match(shown, /outgoing \$25\.00/);
});

test('should_match_quotes_across_white_space_the_way_the_quote_check_does', () => {
  const page = 'Paper Statement\n\n$4.00\nGift Cards\n\n$4.00';
  const mask = coveredMask(page, ['Paper Statement $4.00']);
  const lines = page.split('\n');
  const start = (i: number) => lines.slice(0, i).reduce((n, l) => n + l.length + 1, 0);
  assert.equal(hasUnquotedPrice(lines[2], start(2), mask), false, 'the first $4.00 is in the quote');
  assert.equal(hasUnquotedPrice(lines[5], start(5), mask), true, 'the second $4.00 is a different place in the text');
});

test('should_show_a_bare_price_with_the_nearest_line_with_words_above_it', () => {
  const text = 'Fee Schedule\nStop Payment Order\n\n$30.00\nWire Fee Incoming\n\n$20.00';
  const shown = unquotedLines(storedTextSource(3, text, null), ['Wire Fee Incoming\n\n$20.00']);
  assert.match(shown, /Stop Payment Order\n\$30\.00/);
  assert.doesNotMatch(shown, /\$20\.00/);
});

test('should_label_pages_reach_lines_past_the_first_message_and_stay_under_the_limit', () => {
  const p1 = 'Overdraft fee $30.00';
  const p2 = `${'Filler words about our history and people\n'.repeat(5)}Stop payment $25.00`;
  const src = storedTextSource(4, `${p1}\n${p2}`, [0, p1.length + 1]);
  const shown = unquotedLines(src, []);
  assert.match(shown, /\[page 1\]\nOverdraft fee \$30\.00/);
  assert.match(shown, /\[page 2\]\n[^]*Stop payment \$25\.00/);
  const long = storedTextSource(5, Array.from({ length: 400 }, (_, i) => `Wire fee ${i} $${i}.00`).join('\n'), null);
  assert.ok(unquotedLines(long, [], 500).length <= 500);
  assert.ok(unquotedLines(long, []).length <= 6_000);
  const tooFar = storedTextSource(6, `${'Wire fee $10.00\n'.repeat(20)}`, null);
  assert.ok(excerpt(tooFar, 50).text.length <= 50, 'the first message is cut at its limit');
  assert.match(unquotedLines(tooFar, ['Wire fee $10.00']), /^$/, 'a quote covers every place it is printed');
});

test('should_scan_a_long_run_of_digits_quickly', () => {
  const page = `Wire fee $${'9'.repeat(50_000)}`;
  const t0 = Date.now();
  assert.equal(hasUnquotedPrice(page, 0, coveredMask(page, [])), true);
  assert.ok(Date.now() - t0 < 1_000);
});

test('should_ask_for_only_the_fees_to_add', () => {
  const m = secondLookMessage('Stop payment $25.00');
  assert.match(m, /<lines>\nStop payment \$25\.00\n<\/lines>/);
  assert.match(m, /"action":"add"/);
  assert.match(m, /empty list/);
});

test('should_keep_the_whole_table_when_one_row_names_a_family', () => {
  const lines = [
    'Welcome to our credit union', 'We are member owned', 'Since 1950', 'Open six days',
    'SHARE DRAFT (Checking)',
    'Debit Card Replacement | $5 | $5',
    'Temporary Checks | FREE | FREE',
    'Advantage Checking | FREE | $4.95',
    'Interest Checking | FREE | FREE',
    'Teen Checking | FREE | FREE',
    'College Checking | FREE | FREE',
    'Thank you', 'Visit any branch', 'Call us', 'Write to us',
  ];
  const picked = pickLines(lines).map((i) => lines[i]);
  assert.ok(picked.includes('Teen Checking | FREE | FREE'), 'a row past the context lines is kept');
  assert.ok(picked.includes('College Checking | FREE | FREE'));
  assert.ok(!picked.includes('Welcome to our credit union'), 'prose before the table is not');
  assert.ok(!picked.includes('Write to us'));
  const prose = ['A line', 'B line', 'C line', 'Stop payment $30', 'D line', 'E line', 'F line', 'G | H'];
  assert.ok(!pickLines(prose).map((i) => prose[i]).includes('G | H'), 'a prose family line does not pull in a table');
});
