// Darwin on every fee family: the type meanings cover each family, a suggested family is kept only
// when it is on the list, and the settle and misfit rules work the same on the new families.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createModelClient, InMemoryLedger, type Transport, type TransportRequest } from '../model/wrapper.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import type { FeeRecord } from '../fees/record.ts';
import { ACCOUNT_FEE_FAMILIES, FAMILIES, FAMILY_DEFS } from '../fees/families.ts';
import { cardProduct, checkDocument, misfit, pairsKnownType, settle, type FeeToCheck } from './check.ts';
import { checkCorrection } from './tools.ts';
import { SYSTEM_PROMPT } from './prompt.ts';

const TEXT = 'Paper Statement Fee $2.00 per month\nCopy of Statement $5.00\nInactive Account Fee $5.00 per month\nOutgoing Domestic Wire $28.00\nDebit Card Replacement $11.00\nSafe Deposit Box Drilling $150.00';
const source = storedTextSource(900000003, TEXT, null);
const T0 = new Date('2026-11-30T00:00:00Z');

function rec(over: Partial<FeeRecord>): FeeRecord {
  return {
    institutionId: 900000003, sourceDocumentId: 900000003, page: null, quote: '', feeName: '', category: null,
    priceKind: 'flat', amountUsd: null, amountMaxUsd: null, ratePct: null, unit: 'per_item', conditions: null, product: null,
    audience: 'consumer', documentDate: null, readAt: T0.toISOString(), runId: 'knox-r', status: 'checked',
    withdrawalReason: null, quoteCheckedAt: T0.toISOString(), quoteCheckVersion: 'quote-check-3', ...over,
  };
}
const statement: FeeToCheck = { family: 'paper_statement', record: rec({ quote: 'Copy of Statement $5.00', feeName: 'Copy of Statement', amountUsd: 5 }) };
const wire: FeeToCheck = { family: 'wire', record: rec({ quote: 'Outgoing Domestic Wire $28.00', feeName: 'Outgoing Domestic Wire', amountUsd: 28 }) };
const dormant = (product: string | null): FeeToCheck => ({ family: 'dormant', record: rec({ quote: 'Inactive Account Fee $5.00 per month', feeName: 'Inactive Account Fee', amountUsd: 5, unit: 'per_month', product }) });
const card = (product: string | null): FeeToCheck => ({ family: 'card_replacement', record: rec({ quote: 'Debit Card Replacement $11.00', feeName: 'Debit Card Replacement', amountUsd: 11, product }) });

function client(replies: string[]) {
  const requests: TransportRequest[] = [];
  const transport: Transport = async (r) => {
    requests.push(r);
    return { text: replies[Math.min(requests.length - 1, replies.length - 1)], usage: { inputTokens: 1000, outputTokens: 100 } };
  };
  const c = createModelClient({ transport, prices: { m: { inputPerMillion: 2, outputPerMillion: 10 } }, capUsd: 400, pauseAtUsd: 200, ledger: new InMemoryLedger(), now: () => T0 });
  return { c, requests };
}
const verdicts = (vs: object[]) => JSON.stringify({ action: 'verdicts', verdicts: vs });
const v = (verdict: 'kept' | 'rejected', reason: any, correction: any = null) => ({ id: 1, verdict, reason, note: 'n', correction });

test('should_give_darwin_the_meaning_of_every_family', () => {
  for (const d of FAMILY_DEFS) assert.ok(SYSTEM_PROMPT.includes(`- ${d.id}: ${d.meaning}.`), d.id);
  assert.doesNotMatch(SYSTEM_PROMPT, /outside every type above \(a deposited item returned, a\s+stop payment/, 'those are families now');
  assert.doesNotMatch(SYSTEM_PROMPT, /an IRA or night\s+deposit fee/, 'IRA and night deposit are families now');
  assert.doesNotMatch(SYSTEM_PROMPT, /buying a gift or prepaid card/, 'buying a gift card is gift_card now');
  for (const f of ['ira', 'ach', 'night_deposit', 'gift_card', 'courier', 'mobile_deposit']) assert.ok(SYSTEM_PROMPT.includes(`   - ${f}: `), f);
});

test('should_keep_a_suggested_family_only_when_it_is_on_the_list', () => {
  for (const f of FAMILIES) assert.deepEqual(checkCorrection({ family: f }, source), { family: f }, f);
  assert.equal(checkCorrection({ family: 'loan_payoff' }, source), null);
});

test('should_settle_a_type_dispute_between_two_new_families_as_disputed_type', async () => {
  const pair = { id: 1, verdict: 'rejected', reason: 'wrong_fee_type', note: 'a statement copy is research', family: 'research_copy' };
  const { c, requests } = client([verdicts([pair]), verdicts([pair])]);
  const r = await checkDocument({ client: c, model: 'm', runId: 'd', source, fees: [statement] });
  assert.equal(requests.length, 2, 'asked once whether it still pairs the types');
  assert.deepEqual([r.verdicts[0].verdict, r.verdicts[0].reason, r.verdicts[0].family], ['kept', 'disputed_type', 'paper_statement']);
  assert.deepEqual(r.verdicts[0].correction, { family: 'research_copy' });
  assert.equal(pairsKnownType(v('rejected', 'wrong_fee_type', { family: 'wire' }), wire), false, 'its own type is no dispute');
  assert.equal(settle(v('rejected', 'wrong_fee_type'), wire).verdict, 'rejected', 'outside every type stays rejected');
});

test('should_turn_empty_fields_into_flags_on_new_families_too', () => {
  assert.equal(settle(v('rejected', 'wrong_product'), wire).reason, 'incomplete_product');
  const unknown: FeeToCheck = { ...wire, record: { ...wire.record, audience: 'unknown' } };
  assert.equal(settle(v('rejected', 'wrong_audience'), unknown).reason, 'incomplete_audience');
  const named: FeeToCheck = { ...wire, record: { ...wire.record, product: 'Gold Checking' } };
  assert.equal(settle(v('rejected', 'wrong_product'), named).verdict, 'rejected', 'a named product the text contradicts stays rejected');
  assert.match(misfit(v('kept', 'incomplete_product'), named) ?? '', /names "Gold Checking"/);
  assert.match(misfit(v('rejected', 'wrong_audience'), wire) ?? '', /needs "audience"/);
});

test('should_reject_an_account_fee_on_a_card_in_every_account_family_but_leave_card_families_alone', () => {
  assert.deepEqual([...ACCOUNT_FEE_FAMILIES], ['monthly_maintenance', 'minimum_balance', 'dormant', 'early_closure']);
  const s = settle(v('kept', 'confirmed'), dormant('Prepaid Card'));
  assert.deepEqual([s.verdict, s.reason], ['rejected', 'wrong_fee_type']);
  assert.match(s.note, /a fee on a card \("Prepaid Card"\) is not a deposit account's dormant fee/);
  assert.equal(settle(v('kept', 'confirmed'), dormant('Regular Savings')).verdict, 'kept');
  assert.equal(cardProduct(card('Debit Card')), null, 'replacing a card is a card fee');
  assert.equal(settle(v('kept', 'confirmed'), card('Debit Card')).verdict, 'kept');
});
