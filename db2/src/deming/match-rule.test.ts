// The matching rule of #3041 (docs/scoring.md, "How a reader fee is paired with a key line"):
// what now pairs, and what must never pair however alike the words are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { familyOf, nameWords, namedIn, pairUp, score, unitsClash, words, type FeeLine } from './score.ts';
import { db1LiveFees } from '../copy/db1.ts';

// A key line copied from DB1: its name is its family, its quote whatever the recorder copied.
const keyLine = (o: Partial<FeeLine>): FeeLine => ({
  institutionId: 1, feeName: 'nsf', quote: 'Return Item Fee: $30 | Stop Payment Fee: $25 | Wire Transfer: $20',
  priceKind: 'flat', amountUsd: 30, unit: 'other', audience: 'unknown', ...o,
});
// A reader fee with its family.
const readerFee = (o: Partial<FeeLine>): FeeLine => ({
  institutionId: 1, feeName: 'Return Item Fee', quote: 'Return Item Fee: $30', family: 'nsf',
  priceKind: 'flat', amountUsd: 30, unit: 'per_item', audience: 'unknown', ...o,
});
const counts = (key: FeeLine[], reader: FeeLine[]) => {
  const t = score(key, reader).total;
  return { matched: t.matched, wrongPrice: t.wrongPrice, extra: t.extra, missed: t.missed };
};

// What now pairs.

test('should_match_when_the_key_quote_runs_into_the_next_cell', () => {
  assert.deepEqual(counts([keyLine({})], [readerFee({})]), { matched: 1, wrongPrice: 0, extra: 0, missed: 0 });
});

test('should_match_on_the_fee_name_before_its_notes', () => {
  const key = keyLine({ feeName: 'continuous od', quote: '$5.00 per day, max 20 days. Daily Overdraft fees are not charged on weekends' });
  const reader = readerFee({
    family: 'overdraft', feeName: 'Daily Overdraft Fee - Fee begins on 4th business day', unit: 'per_day',
    quote: 'Daily Overdraft Fee - Fee begins on 4th business day | $5.00 per day', amountUsd: 5,
  });
  assert.equal(counts([{ ...key, amountUsd: 5, unit: 'per_day' }], [reader]).matched, 1);
});

test('should_read_a_footnote_number_and_a_plural_as_the_plain_word', () => {
  assert.deepEqual([...words('Continuous Overdraft Fee6 | Items')], ['continuous', 'overdraft', 'item']);
  assert.deepEqual([...nameWords('Courtesy Pay Coverage on Overdraft2')], ['courtesy', 'pay', 'coverage', 'overdraft']);
});

test('should_treat_a_statement_cycle_and_a_month_as_one_unit', () => {
  assert.equal(unitsClash({ unit: 'per_statement' } as FeeLine, { unit: 'per_month' } as FeeLine), false);
  assert.equal(unitsClash({ unit: 'other' } as FeeLine, { unit: 'per_day' } as FeeLine), false);
});

test('should_never_trade_an_exact_pair_for_two_looser_ones', () => {
  // Pairing to raise the count would give A to b and B to a (each 67% alike) instead of A to a
  // (identical). The most alike pair is made first; b and B are different fees and stay apart.
  const key = [
    keyLine({ feeName: 'overdraft', quote: 'Overdraft Item Paid $30', unit: 'per_item' }),
    keyLine({ feeName: 'overdraft', quote: 'Overdraft Item Returned $30', unit: 'per_item' }),
  ];
  const reader = [
    readerFee({ family: 'overdraft', feeName: 'Overdraft Item Paid', quote: 'Overdraft Item Paid $30' }),
    readerFee({ family: 'overdraft', feeName: 'Overdraft Paid Daily', quote: 'Overdraft Paid Daily $30' }),
  ];
  assert.deepEqual(counts(key, reader), { matched: 1, wrongPrice: 0, extra: 1, missed: 1 });
  assert.deepEqual(pairUp(key, reader), [{ k: 0, r: 0 }]);
});

test('should_pair_by_price_first_then_likeness_then_document_order', () => {
  // Same price beats a closer description at another price; equal likeness goes in key order.
  const key = [keyLine({ quote: 'Return Item Fee: $30' }), keyLine({ quote: 'Return Item Fee: $30' })];
  const reader = [readerFee({ amountUsd: 25, quote: 'Return Item Fee: $25' }), readerFee({})];
  assert.deepEqual(pairUp(key, reader), [{ k: 0, r: 1 }, { k: 1, r: 0 }]);
  assert.deepEqual(counts(key, reader), { matched: 1, wrongPrice: 1, extra: 0, missed: 0 });
});

test('should_still_report_a_wrong_price_when_the_descriptions_are_alike', () => {
  const key = keyLine({ quote: 'Return Item Fee: $28' , amountUsd: 28 });
  assert.deepEqual(counts([key], [readerFee({ quote: 'Return Item Fee: $25', amountUsd: 25 })]),
    { matched: 0, wrongPrice: 1, extra: 0, missed: 0 });
});

// What must never pair.

test('should_not_match_a_different_price_on_the_fee_name_alone', () => {
  // The reader's name sits in the key's long quote, but the price differs: no pair at all,
  // so it is an extra and a miss, not a match and not a wrong price.
  assert.deepEqual(counts([keyLine({})], [readerFee({ amountUsd: 25, quote: 'Return Item Fee: $25' })]),
    { matched: 0, wrongPrice: 0, extra: 1, missed: 1 });
});

test('should_not_match_a_different_family_even_on_the_same_words_and_price', () => {
  const key = keyLine({ feeName: 'nsf', quote: 'NSF Fee & Courtesy Pay Fee | $30.00 per item', unit: 'per_item' });
  const reader = readerFee({ family: 'overdraft', feeName: 'NSF Fee & Courtesy Pay Fee', quote: key.quote });
  assert.deepEqual(counts([key], [reader]), { matched: 0, wrongPrice: 0, extra: 1, missed: 1 });
});

test('should_not_match_different_units', () => {
  const key = keyLine({ feeName: 'overdraft', quote: 'Extended Overdraft Fee $35', amountUsd: 35, unit: 'one_time' });
  const reader = readerFee({ family: 'overdraft', feeName: 'Overdraft Fee', quote: 'Overdraft Fee | $35.00', amountUsd: 35, unit: 'per_item' });
  assert.equal(counts([key], [reader]).matched, 0);
});

test('should_not_match_on_the_name_when_a_family_is_unknown', () => {
  // A reader fee with no family, and a key name that is not a known family, get only the
  // likeness test, so a bare "NSF" still does not pass for "Safe deposit box NSF".
  const key = keyLine({ feeName: 'safe deposit box nsf', quote: 'Safe deposit box NSF fee $30.00 | Box drilling $150' });
  assert.equal(familyOf(key, true), null);
  assert.equal(counts([key], [readerFee({ feeName: 'NSF', quote: 'NSF $30.00' })]).matched, 0);
  const nsfKey = keyLine({});
  assert.equal(counts([nsfKey], [readerFee({ family: null })]).matched, 0);
});

test('should_not_match_on_the_name_when_the_products_differ', () => {
  const key = keyLine({ feeName: 'monthly maintenance', quote: 'Business Checking $5.00 per month | Savings $5', amountUsd: 5, product: 'Business Checking' });
  const reader = readerFee({ family: 'monthly_maintenance', feeName: 'Checking', quote: 'Checking $5.00', amountUsd: 5, unit: 'per_month', product: 'Youth Savings' });
  assert.equal(counts([key], [reader]).matched, 0);
});

test('should_not_match_on_a_name_made_only_of_filler', () => {
  assert.equal(nameWords('Fee').size, 0);
  assert.equal(namedIn(readerFee({ feeName: 'Fee' }), keyLine({})), false);
});

test('should_not_use_a_key_family_label_as_a_printed_fee_name', () => {
  // The key line's name "overdraft" is its family, not words the document printed, so finding
  // "overdraft" in the reader's quote proves nothing. Its quote holds only the price.
  const key = keyLine({ feeName: 'overdraft', quote: '$30.00', unit: 'per_item' });
  const reader = readerFee({ family: 'overdraft', feeName: 'Courtesy Pay', quote: 'Courtesy Pay (Overdraft) $30.00' });
  assert.equal(counts([key], [reader]).matched, 0);
});

test('should_not_route_around_the_family_rule_by_pairing_a_blocked_line_elsewhere', () => {
  // Four free lines printed as "Non-sufficient Funds Fee - Item Paid/Returned" and "Overdraft Fee -
  // Item Paid/Returned". The key files "Item Paid" as overdraft and "Item Returned" as NSF; the
  // reader files by the printed name. Two pairs agree exactly; the other two are blocked by family
  // and must not be paired with a near-alike line of the right family instead.
  const free = { priceKind: 'free' as const, amountUsd: null, unit: 'per_item' };
  const nsfPaid = 'Non-sufficient Funds Fee – Item Paid | No charge';
  const nsfReturned = 'Non-sufficient Funds Fee – Item Returned | No charge';
  const odPaid = 'Overdraft Fee – Item Paid | No charge';
  const odReturned = 'Overdraft Fee – Item Returned | No charge';
  const key = [
    keyLine({ ...free, feeName: 'overdraft', quote: nsfPaid }), keyLine({ ...free, feeName: 'overdraft', quote: odPaid }),
    keyLine({ ...free, feeName: 'nsf', quote: nsfReturned }), keyLine({ ...free, feeName: 'nsf', quote: odReturned }),
  ];
  const fee = (family: string, quote: string) => readerFee({ ...free, family, feeName: quote.split(' | ')[0], quote });
  const reader = [fee('nsf', nsfPaid), fee('nsf', nsfReturned), fee('overdraft', odPaid), fee('overdraft', odReturned)];
  assert.deepEqual(counts(key, reader), { matched: 2, wrongPrice: 0, extra: 2, missed: 2 });
});

test('should_not_use_a_DB1_live_fee_name_made_from_its_fee_key', () => {
  const [made] = db1LiveFees([[1, null, 30, 'per_item', 'consumer', null, 'nsf']]); // name "nsf", from the key
  const key = keyLine({ quote: 'NSF fee | $30 | Stop Payment | $30' });
  assert.equal(namedIn(made, key), false);
  const [printed] = db1LiveFees([[1, 'NSF fee', 30, 'per_item', 'consumer', null, 'nsf']]);
  assert.equal(counts([key], [printed]).matched, 1);
});

test('should_pin_the_overdraft_sibling_limit_and_let_the_right_row_win', () => {
  // Families are coarse: an overdraft-transfer key line can pair by name with a reader's overdraft
  // fee at the same price and unit when the reader missed the transfer row ...
  const transfer = keyLine({ feeName: 'od protection transfer', quote: 'Overdraft Transfer Fee | $5.00 per transfer', amountUsd: 5, unit: 'per_item' });
  const odFee = readerFee({ family: 'overdraft', feeName: 'Overdraft Fee', quote: 'Overdraft Fee | $5.00', amountUsd: 5 });
  assert.equal(counts([transfer], [odFee]).matched, 1);
  // ... but when the reader has both rows, the one-to-one pairing gives the key line to the transfer row.
  const transferRow = readerFee({ family: 'overdraft', feeName: 'Overdraft Transfer Fee', quote: 'Overdraft Transfer Fee | $5.00 per transfer', amountUsd: 5 });
  const r = score([transfer], [odFee, transferRow]);
  assert.deepEqual(counts([transfer], [odFee, transferRow]), { matched: 1, wrongPrice: 0, extra: 1, missed: 0 });
  assert.deepEqual(pairUp([transfer], [odFee, transferRow]), [{ k: 0, r: 1 }]);
  assert.equal(r.total.matched, 1);
});
