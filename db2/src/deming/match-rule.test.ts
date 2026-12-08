// The matching rule of #3041 (docs/scoring.md, "How a reader fee is paired with a key line"):
// what now pairs, and what must never pair however alike the words are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { familyOf, nameWords, namedIn, pairUp, sameFee, score, unitsClash, words, type FeeLine } from './score.ts';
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

test('should_not_clash_two_free_lines_on_unit_only_when_they_quote_the_same_words', () => {
  const free = { priceKind: 'free', amountUsd: null } as const;
  const q = 'Bill Payer                FREE';
  assert.equal(unitsClash({ ...free, quote: q, unit: 'per_month' } as FeeLine, { ...free, quote: 'Bill Payer FREE', unit: 'per_item' } as FeeLine), false);
  assert.equal(unitsClash({ ...free, quote: 'ATM Card Replacement: Free', unit: 'per_item' } as FeeLine,
    { ...free, quote: 'ATM Card Annual Fee: Free', unit: 'per_year' } as FeeLine), true, 'two free services');
  assert.equal(unitsClash({ priceKind: 'flat', amountUsd: 2, quote: q, unit: 'per_month' } as FeeLine,
    { priceKind: 'flat', amountUsd: 2, quote: q, unit: 'per_item' } as FeeLine), true, 'a priced fee keeps its unit');
});

test('should_treat_per_item_and_one_time_as_one_unit_only_for_one_printed_fee_charged_once_to_an_account', () => {
  const q = 'IRA Transfer Out: $50.00/transfer';
  const once = { priceKind: 'flat', amountUsd: 50, quote: q, unit: 'one_time' } as FeeLine;
  const each = { ...once, unit: 'per_item' } as FeeLine;
  for (const f of ['ira', 'early_closure', 'dormant'] as const) assert.equal(unitsClash(once, each, f), false, f);
  for (const f of ['overdraft', 'wire', null] as const) assert.equal(unitsClash(once, each, f), true, String(f));
  assert.equal(unitsClash(once, { ...each, unit: 'per_month' }, 'ira'), true, 'a monthly IRA fee is another fee');
  assert.equal(unitsClash(once, { ...each, quote: 'IRA Distribution $50.00 per withdrawal' }, 'ira'), true, 'another printed fee');
});

test('should_match_an_ira_transfer_read_per_item_with_its_key_line_one_time', () => {
  const key = keyLine({ family: 'ira', feeName: 'IRA Transfer Out', quote: 'IRA Transfer Out: $50.00/transfer', amountUsd: 50, unit: 'one_time' });
  const reader = readerFee({ family: 'ira', feeName: 'IRA Transfer Out', quote: 'IRA Transfer Out: $50.00/transfer', amountUsd: 50, unit: 'per_item' });
  assert.equal(counts([key], [reader]).matched, 1);
});

test('should_never_pair_across_units_on_the_new_exemptions_when_the_fees_differ', () => {
  // Free services in one family with different units and different printed lines.
  const freeKey = keyLine({ family: 'atm', feeName: 'ATM Card Replacement', quote: 'ATM Card Replacement: Free', priceKind: 'free', amountUsd: null, unit: 'per_item' });
  const freeReader = readerFee({ family: 'atm', feeName: 'ATM Card Annual Fee', quote: 'ATM Card Annual Fee: Free', priceKind: 'free', amountUsd: null, unit: 'per_year' });
  assert.equal(counts([freeKey], [freeReader]).matched, 0);
  // A key line quoting a closing fee and a distribution together, against the distribution alone.
  const iraKey = keyLine({ feeName: 'ira', quote: 'IRA Closing Fee: $25 | IRA Distribution: $25 per withdrawal', amountUsd: 25, unit: 'one_time' });
  const distribution = readerFee({ family: 'ira', feeName: 'IRA Distribution', quote: 'IRA Distribution: $25 per withdrawal', amountUsd: 25, unit: 'per_item' });
  assert.equal(counts([iraKey], [distribution]).matched, 0);
  // A key line with no family: the reader's own family cannot excuse the unit.
  const closing = 'Account Closing Fee: $25';
  const noFamily = keyLine({ feeName: 'Account Closing Fee', quote: closing, amountUsd: 25, unit: 'one_time' });
  const claimsIra = readerFee({ family: 'ira', feeName: 'Account Closing Fee', quote: closing, amountUsd: 25, unit: 'per_item' });
  assert.equal(counts([noFamily], [claimsIra]).matched, 0);
});

test('should_match_a_reader_row_named_by_its_label_inside_a_key_tier_quote', () => {
  const tiers = 'Overdraft Item Fee: based on item amount\n$0 - $10.00: $0 fee\n$10.01 - $20.00: $10.00 fee\n$20.01 - $30.00: $20.00 fee';
  const key = keyLine({ family: 'overdraft', feeName: 'Overdraft Item Fee', quote: tiers, amountUsd: 10, unit: 'per_item' });
  const row = readerFee({ family: 'overdraft', feeName: '$10.01 - $20.00', quote: '$10.01 - $20.00: $10.00 fee', amountUsd: 10 });
  assert.equal(counts([key], [row]).matched, 1);
});

test('should_never_match_a_row_inside_a_key_quote_on_another_family_price_or_a_mid_row_start', () => {
  const tiers = 'Overdraft Item Fee: based on item amount\n$10.01 - $20.00: $10.00 fee\n$20.01 - $30.00: $20.00 fee';
  const key = keyLine({ family: 'overdraft', feeName: 'Overdraft Item Fee', quote: tiers, amountUsd: 10, unit: 'per_item' });
  const row = { family: 'overdraft', feeName: '$20.01 - $30.00', quote: '$20.01 - $30.00: $20.00 fee', amountUsd: 20 };
  assert.equal(counts([key], [readerFee(row)]).matched, 0, 'another tier\'s price');
  assert.equal(counts([key], [readerFee({ ...row, family: 'nsf', amountUsd: 10, quote: '$10.01 - $20.00: $10.00 fee' })]).matched, 0, 'another family');
  const extended = keyLine({ family: 'overdraft', feeName: 'Extended Overdraft Fee', amountUsd: 30,
    quote: 'Return Item Fee: $30 | Paid Item Fee: $30 | Extended Overdraft Fee $30 after five days overdrawn' });
  assert.equal(counts([extended], [readerFee({ family: 'overdraft', feeName: 'Item', quote: 'Overdraft Fee $30', amountUsd: 30 })]).matched, 0,
    'a quote that starts inside another fee\'s name is not a row of it');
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

test('should_not_count_a_family_label_name_as_alike_a_printed_name', () => {
  // The key line's name "nsf" is its family. Without this rule "NSF Fee" would be 100% alike every
  // NSF key line at the same price, whatever the key's quote says.
  const key = keyLine({ quote: 'Paid item into overdraft, charged per item | $30', unit: 'per_item' });
  assert.equal(sameFee(key, readerFee({ feeName: 'NSF Fee', quote: 'NSF Fee $30' })), 0);
  assert.equal(counts([key], [readerFee({ feeName: 'NSF Fee', quote: 'NSF Fee $30' })]).matched, 0);
});

test('should_not_pair_an_overdraft_fee_with_an_overdraft_transfer_line', () => {
  // od_transfer is its own family (src/fees/families.ts), so an overdraft fee at the transfer's
  // price never takes the transfer line, by likeness or by name.
  const transfer = keyLine({ feeName: 'od protection transfer', quote: 'Overdraft Fee | $5.00 per transfer from savings', amountUsd: 5, unit: 'per_item' });
  const odFee = readerFee({ family: 'overdraft', feeName: 'Overdraft Fee', quote: 'Overdraft Fee | $5.00', amountUsd: 5 });
  assert.deepEqual(counts([transfer], [odFee]), { matched: 0, wrongPrice: 0, extra: 1, missed: 1 });
  const transferRow = readerFee({ family: 'od_transfer', feeName: 'Overdraft Fee', quote: 'Overdraft Fee | $5.00 per transfer from savings', amountUsd: 5 });
  assert.deepEqual(pairUp([transfer], [odFee, transferRow]), [{ k: 0, r: 1 }]);
});

test('should_not_pair_on_a_one_word_name_with_little_else_in_common', () => {
  // "Club Fee" names one word, "club", which also sits in the key line's long quote for another
  // fee of the family at the same price. One word and 29% likeness do not single the fee out.
  const key = keyLine({ feeName: 'monthly maintenance', quote: 'Regular Share Monthly Fee | $5.00 | Christmas Club | Free', amountUsd: 5, unit: 'per_month' });
  const club = readerFee({ family: 'monthly_maintenance', feeName: 'Club Fee', quote: 'Club Fee $5.00', amountUsd: 5, unit: 'per_month' });
  assert.equal(counts([key], [club]).matched, 0);
  // Two specific words in the quote, or a one-word name with 40% likeness, do.
  const twoWords = readerFee({ family: 'monthly_maintenance', feeName: 'Regular Share', quote: 'Regular Share $5.00', amountUsd: 5, unit: 'per_month' });
  assert.equal(counts([key], [twoWords]).matched, 1);
  const lowBalance = keyLine({ feeName: 'minimum balance', quote: 'A low balance fee of $6.95 will be imposed every statement cycle', amountUsd: 6.95 });
  const reader = readerFee({ family: 'minimum_balance', feeName: 'low balance fee', quote: 'low balance fee of $6.95', amountUsd: 6.95 });
  assert.equal(counts([lowBalance], [reader]).matched, 1);
});

test('should_pin_the_limit_that_a_misread_price_can_match_a_neighbouring_line', () => {
  // Known limit (docs/scoring.md): the key's NSF line quote runs on into the next row. A reader
  // that misreads "Returned Item" as $30 matches the NSF line by name at that price, where the old
  // rule called it a wrong price on the Returned Item line. Same-price pairs come first.
  const key = [
    keyLine({ quote: 'NSF Fee | $30 per presentment, maximum three per day | Returned Item | $25', unit: 'per_item' }),
    keyLine({ quote: 'Returned Item | $25', amountUsd: 25, unit: 'per_item' }),
  ];
  const misread = readerFee({ feeName: 'Returned Item', quote: 'Returned Item | $30', amountUsd: 30 });
  assert.deepEqual(counts(key, [misread]), { matched: 1, wrongPrice: 0, extra: 0, missed: 1 });
});
