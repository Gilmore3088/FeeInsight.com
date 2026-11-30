// The plain unit rule: a unit Knox reads is settled from the fee's own printed words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settleUnit, type UnitFacts } from './units.ts';

const f = (unit: UnitFacts['unit'], feeName: string, quote: string, conditions: string | null = null): UnitFacts =>
  ({ unit, feeName, quote, conditions });

test('should_read_a_one_time_fee_charged_each_time_a_service_is_used_as_per_item', () => {
  assert.equal(settleUnit(f('one_time', 'Box Drilling', 'Box Drilling $ 250.00')), 'per_item');
  assert.equal(settleUnit(f('one_time', 'Debit Card Replacement', 'Debit Card Replacement | $10.00')), 'per_item');
  assert.equal(settleUnit(f('one_time', 'Late Fee', 'Late Fee | $ 10.00')), 'per_item');
});

test('should_keep_one_time_when_the_words_say_the_fee_is_charged_once', () => {
  assert.equal(settleUnit(f('one_time', 'Undeliverable Address', 'Undeliverable Address (one-time charge) | $5.00')), 'one_time');
  assert.equal(settleUnit(f('one_time', 'Account Closed within 90 Days of Opening', 'Account Closed within 90 Days of Opening $25.00')), 'one_time');
  assert.equal(settleUnit(f('one_time', 'Escheat Processing Fee', 'Escheat Processing Fee | $50.00/Account')), 'one_time');
  assert.equal(settleUnit(f('one_time', 'Setup', 'Bill pay setup $5.00', 'charged once')), 'one_time');
  assert.equal(settleUnit(f('one_time', 'Dormant Account', 'Dormant Account | $25.00')), 'one_time');
  assert.equal(settleUnit(f('one_time', 'Inactive Account Fee', 'Inactive Account Fee $20.00')), 'one_time');
  assert.equal(settleUnit(f('one_time', 'Service Fee', 'Service Fee after 24 months $10.00')), 'one_time');
  assert.equal(settleUnit(f('one_time', 'Unclaimed Property', 'Unclaimed Property | $15.00')), 'one_time');
});

const fam = (unit: UnitFacts['unit'], family: string, feeName: string, quote: string, conditions: string | null = null): UnitFacts =>
  ({ unit, feeName, quote, conditions, family });

test('should_read_an_accounts_closing_or_turn_over_fee_read_per_item_as_one_time', () => {
  assert.equal(settleUnit(fam('per_item', 'early_closure', 'New Account Closing within 90 Days', 'New Account Closing within 90 Days3 | $30.00')), 'one_time');
  assert.equal(settleUnit(fam('per_item', 'early_closure', 'Cancel Membership < 180 days', 'Cancel Membership < 180 days | $20.00 per account')), 'one_time');
  assert.equal(settleUnit(fam('per_item', 'dormant', 'Escheatment Processing', 'Escheatment Processing | $100')), 'one_time');
  assert.equal(settleUnit(fam('per_item', 'ira', 'IRA Closing and IRA Transfer', 'IRA Closing and IRA Transfer | $25.00')), 'one_time');
});

test('should_keep_per_item_for_a_closing_fee_that_repeats_or_belongs_to_another_family', () => {
  assert.equal(settleUnit(fam('per_item', 'dormant', 'Dormant Account', 'Dormant Account | $5.00 per month')), 'per_item');
  assert.equal(settleUnit(fam('per_item', 'early_closure', 'Christmas Club withdrawal', 'Christmas Club early withdrawal | $5.00')), 'per_item');
  assert.equal(settleUnit(fam('per_item', 'ira', 'IRA annual fee', 'IRA annual fee, closed or open | $10.00')), 'per_item');
  assert.equal(settleUnit(fam('per_item', 'research_copy', 'Closed account statement copy', 'Closed account statement copy | $5.00')), 'per_item');
  assert.equal(settleUnit(f('per_item', 'Account Closed within 90 Days', 'Account Closed within 90 Days $25.00')), 'per_item', 'no family, no change');
  assert.equal(settleUnit(fam('per_item', 'dormant', 'Escheated Account', 'Escheated Account | $40.00 per item')), 'per_item');
  assert.equal(settleUnit(fam('per_item', 'dormant', 'Escheatment notification', 'Escheatment notification | $2 per notice')), 'per_item');
  assert.equal(settleUnit(fam('per_item', 'ira', 'IRA Transfer Out', 'IRA Transfer Out: $50.00/transfer')), 'per_item');
  assert.equal(settleUnit(fam('per_item', 'early_closure', 'Christmas Club Withdrawal', 'Christmas Club Withdrawal $5.00')), 'per_item');
  assert.equal(settleUnit(fam('per_item', 'early_closure', 'Escheat', 'Escheat | $25.00')), 'per_item', 'escheat is not a closing word for early_closure');
});

test('should_read_a_statement_copy_priced_per_statement_as_per_item', () => {
  assert.equal(settleUnit(f('per_statement', 'Statement Copies', 'Statement Copies | $2.00 per statement')), 'per_item');
  assert.equal(settleUnit(f('per_statement', 'Account activity/statement printout (per statement)',
    'Account activity/statement printout (per statement) | $3.00')), 'per_item');
});

test('should_keep_per_statement_for_a_charge_each_cycle', () => {
  assert.equal(settleUnit(f('per_statement', 'Paper Statement Fee', 'Paper Statement Fee | $1.00 per statement')), 'per_statement');
  assert.equal(settleUnit(f('per_statement', 'Check Copies with Statement', 'Check Copies with Statement $2.00 each statement cycle')), 'per_statement');
});

test('should_leave_every_other_unit_as_read', () => {
  for (const u of ['per_item', 'per_day', 'per_month', 'per_quarter', 'per_year', 'per_hour', 'other'] as const) {
    assert.equal(settleUnit(f(u, 'Box Drilling copy', 'Box Drilling copy $5')), u);
  }
});
