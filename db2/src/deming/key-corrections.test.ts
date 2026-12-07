import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyCorrections, type Correction, type CorrectionsFile } from './key-corrections.ts';
import type { KeyFile, KeyLine } from './key-file.ts';

const TEXT = 'Fee schedule\n\nReturned Item | $25\n\nMonthly Service Charge No fee | Paper statement $5.00 per month\n';
const texts = new Map([[10, { text: TEXT, pageStarts: null }]]);

const line = (over: Partial<KeyLine> = {}): KeyLine => ({
  institutionId: 1, textId: 10, page: null, quote: 'Returned Item | $28', feeName: 'Returned Item',
  priceKind: 'flat', amountUsd: 28, amountMaxUsd: null, ratePct: null, unit: 'per_item', conditions: null,
  product: null, audience: 'unknown', recordedBy: 'person (DB1 answer key)', ...over,
});
const practiceKey = (over: Partial<KeyFile> = {}): KeyFile => ({
  name: 'practice', kind: 'dev', status: 'sealed', drawSeed: null, drawRule: 'r',
  institutions: [{ institutionId: 1, name: 'A Bank', charter: 'bank', drawRank: null,
    documents: [{ textId: 10, sourceDocumentId: null, url: 'u', textSha: null, fetchedAt: null }], notes: null }],
  lines: [line()], confirmations: [], ...over,
});
const priceFix = (over: Partial<Correction> = {}): Correction => ({
  id: 'K0001', kind: 'price', institutionId: 1, textId: 10,
  line: { institutionId: 1, feeName: 'Returned Item', quote: 'Returned Item | $28', priceKind: 'flat', amountUsd: 28 },
  change: { quote: 'Returned Item | $25', amountUsd: 25 }, add: null,
  evidence: 'Returned Item | $25', why: 'the text says $25', decision: 'accept', decidedBy: 'James Gilmore', ...over,
});
const file = (corrections: Correction[]): CorrectionsFile => ({ name: 'c', forKey: 'practice', proposedBy: 'p', rule: 'r', corrections });

test('should_apply_an_accepted_correction_and_leave_the_input_key_as_it_was', () => {
  const k = practiceKey();
  const r = applyCorrections(k, file([priceFix()]), texts);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.applied, ['K0001']);
  assert.equal(r.key.lines[0].amountUsd, 25);
  assert.match(r.key.lines[0].recordedBy, /corrected K0001 \(James Gilmore\)/);
  assert.equal(k.lines[0].amountUsd, 28);
});

test('should_not_apply_a_correction_no_person_has_accepted', () => {
  const r = applyCorrections(practiceKey(), file([priceFix({ decision: null, decidedBy: null }), priceFix({ id: 'K0002', decision: 'reject' })]), texts);
  assert.deepEqual(r.applied, []);
  assert.deepEqual(r.waiting, ['K0001']);
  assert.equal(r.key.lines[0].amountUsd, 28);
});

test('should_refuse_an_acceptance_by_a_model_or_anyone_not_listed', () => {
  for (const who of ['Claude session', 'James', 'Someone Else', '']) {
    const r = applyCorrections(practiceKey(), file([priceFix({ decidedBy: who })]), texts);
    assert.match(r.problems.join(), /name a person on the list/, who);
    assert.deepEqual(r.applied, []);
  }
});

test('should_accept_a_delegated_decision_and_record_who_made_it', () => {
  const r = applyCorrections(practiceKey(), file([priceFix({ decidedBy: 'Claude for James Gilmore', decisionReason: 'the text prints $25' })]), texts);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.applied, ['K0001']);
  assert.match(r.key.lines[0].recordedBy, /corrected K0001 \(Claude for James Gilmore\)/);
});

test('should_refuse_corrections_written_for_another_key', () => {
  const r = applyCorrections(practiceKey({ name: 'other-key' }), file([priceFix()]), texts);
  assert.match(r.problems.join(), /for "practice", not "other-key"/);
  const narrowed = applyCorrections(practiceKey({ name: 'practice-knox-families' }), file([priceFix()]), texts);
  assert.deepEqual(narrowed.problems, []);
});

test('should_refuse_a_correction_whose_line_belongs_to_another_text_or_institution', () => {
  const r = applyCorrections(practiceKey(), file([priceFix({ textId: 11 })]), new Map([...texts, [11, { text: TEXT, pageStarts: null }]]));
  assert.match(r.problems.join(), /not the correction's 1, text 11/);
});

test('should_refuse_evidence_that_is_a_bare_price_or_too_short', () => {
  for (const evidence of ['$25', 'Item | $25']) {
    const r = applyCorrections(practiceKey(), file([priceFix({ evidence })]), texts);
    assert.match(r.problems.join(), /at least 12 characters/, evidence);
  }
});

test('should_never_correct_a_sealed_key', () => {
  const r = applyCorrections(practiceKey({ kind: 'sealed', drawSeed: 's' }), file([priceFix()]), texts);
  assert.match(r.problems.join(), /only a practice \(dev\) key/);
  assert.deepEqual(r.applied, []);
});

test('should_refuse_evidence_that_is_not_in_the_stored_text', () => {
  const r = applyCorrections(practiceKey(), file([priceFix({ evidence: 'Returned Item | $20' })]), texts);
  assert.match(r.problems.join(), /evidence is not in stored text 10/);
});

test('should_refuse_a_correction_that_breaks_the_quote_check', () => {
  // The new price is not in the new quote.
  const r = applyCorrections(practiceKey(), file([priceFix({ change: { quote: 'Returned Item | $25', amountUsd: 30 } })]), texts);
  assert.match(r.problems.join(), /fails the quote check/);
});

test('should_list_a_correction_whose_line_is_not_in_a_narrowed_key', () => {
  const r = applyCorrections(practiceKey({ lines: [] }), file([priceFix()]), texts);
  assert.deepEqual(r.notInKey, ['K0001']);
  assert.deepEqual(r.problems, []);
});

test('should_add_a_missing_line_with_the_person_named', () => {
  const { recordedBy: _, ...add } = line({ quote: 'Monthly Service Charge No fee', feeName: 'Monthly Service Charge', priceKind: 'free', amountUsd: null, unit: 'per_month' });
  const r = applyCorrections(practiceKey(), file([priceFix({ id: 'K0003', kind: 'missing_line', line: null, change: null, add, evidence: 'Monthly Service Charge No fee' })]), texts);
  assert.deepEqual(r.problems, []);
  assert.equal(r.key.lines.length, 2);
  assert.equal(r.key.lines[1].recordedBy, 'James Gilmore (practice-key correction K0003)');
});
