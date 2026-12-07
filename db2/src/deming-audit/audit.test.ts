import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { KeyFile, KeyLine } from '../deming/key-file.ts';
import type { FeeRecord, Unit } from '../fees/record.ts';
import type { PriceKind } from '../deming/score.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { auditRun, type AuditInput } from './audit.ts';
import { FEE_PAGES_VERSION } from '../knox/fee-pages.ts';
import { noFeeName, outOfScope, ownCell, priceNotInQuote } from './key-side.ts';
import { auditMarkdown, writeAudit } from './report.ts';
import { locate, squashed } from './text.ts';
import type { Row } from './trace.ts';

// One fee schedule that loses one key line at each step. Line by line:
const FILLER = Array.from({ length: 6 }, (_, i) => `Terms of use paragraph ${i + 1} applies to everything here.`);
const TEXT = [
  'Fee Schedule',
  'NSF Fee | $30.00 per item',                  // matched
  'Stop Payment | $25.00',                      // Knox handed it in; the quote check dropped it
  'Legal Process | $100.00',                    // shown to Knox, nothing reported
  'Wire Transfer Outgoing | $20.00',            // Knox filed it under atm
  "Cashier's Check | $10.00",                   // Darwin rejected it
  'Overdraft Fee | $32.00',                     // Knox recorded another product: the scorer keeps them apart
  'Photo Copy | $3.00',                         // a reader fee with no key line
  'Notary Service',                             // its price is printed in another column, far below
  ...FILLER,
  '$5.00',
  ...FILLER,
  'Check account balances | FREE',              // no family word near it: not in Knox's first message
].join('\n');

function keyLine(institutionId: number, textId: number, feeName: string, quote: string, priceKind: PriceKind, amountUsd: number | null, o: Partial<KeyLine> = {}): KeyLine {
  return {
    institutionId, textId, page: null, quote, feeName, priceKind, amountUsd, amountMaxUsd: null, ratePct: null,
    unit: priceKind === 'flat' ? 'per_item' : 'other', conditions: null, product: null, audience: 'consumer', recordedBy: 'test', ...o,
  };
}

const LINES: KeyLine[] = [
  keyLine(1, 7, 'nsf', 'NSF Fee | $30.00 per item', 'flat', 30),
  keyLine(1, 7, 'stop payment', 'Stop Payment | $25.00', 'flat', 25),
  keyLine(1, 7, 'legal process', 'Legal Process | $100.00', 'flat', 100),
  keyLine(1, 7, 'wire domestic outgoing', 'Wire Transfer Outgoing | $20.00', 'flat', 20),
  keyLine(1, 7, 'cashiers check', "Cashier's Check | $10.00", 'flat', 10),
  keyLine(1, 7, 'overdraft', 'Overdraft Fee | $32.00', 'flat', 32, { product: 'Checking' }),
  keyLine(1, 7, 'notary fee', 'Notary Service | $5.00', 'flat', 5),
  keyLine(1, 7, 'balance inquiry', 'Check account balances | FREE', 'free', null),
  keyLine(1, 7, 'stop payment', 'Stop Payment Renewal | $15.00', 'flat', 15),   // not in the text
  keyLine(1, 7, 'other fee', 'Person to Person Transfer | $1.00', 'flat', 1),              // outside the families
  keyLine(1, 7, 'wire domestic incoming', 'Incoming wires vary by type', 'varies', null), // not scored
  keyLine(2, 8, 'nsf', 'NSF Fee | $30.00', 'flat', 30),                         // institution 2: nothing fetched
];

const KEY: KeyFile = {
  name: 'audit-test', kind: 'dev', status: 'drafting', drawSeed: null, drawRule: 'test key',
  institutions: [1, 2].map((id) => ({
    institutionId: id, name: `Institution ${id}`, charter: 'bank' as const, drawRank: null,
    documents: [{ textId: id + 6, sourceDocumentId: null, url: '', textSha: null, fetchedAt: null }], notes: null,
  })),
  lines: LINES, confirmations: [],
};

function fee(family: string, feeName: string, quote: string, amountUsd: number, o: Partial<FeeRecord> = {}): Row {
  const record: FeeRecord = {
    institutionId: 1, sourceDocumentId: 7, page: null, quote, feeName, category: null, priceKind: 'flat', amountUsd,
    amountMaxUsd: null, ratePct: null, unit: 'per_item' as Unit, conditions: null, product: null, audience: 'consumer',
    documentDate: null, readAt: '2026-11-30T00:00:00Z', runId: 'r', status: 'checked', withdrawalReason: null,
    quoteCheckedAt: '2026-11-30T00:00:00Z', quoteCheckVersion: 'quote-check-5', ...o,
  };
  return { family, record };
}

const KNOX: Row[] = [
  fee('nsf', 'NSF Fee', 'NSF Fee | $30.00 per item', 30),
  fee('atm', 'Wire Transfer Outgoing', 'Wire Transfer Outgoing | $20.00', 20),
  fee('official_check', "Cashier's Check", "Cashier's Check | $10.00", 10),
  fee('overdraft', 'Overdraft Fee', 'Overdraft Fee | $32.00', 32, { product: 'Savings' }),
  fee('research_copy', 'Photo Copy', 'Photo Copy | $3.00', 3),
];
const VERDICTS: Row[] = KNOX.map((r) => (r.record.feeName === "Cashier's Check"
  ? { ...r, verdict: 'rejected' as const, reason: 'wrong_price' }
  : { ...r, verdict: 'kept' as const, reason: 'confirmed' }));

function input(o: Partial<AuditInput> = {}): AuditInput {
  return {
    key: KEY,
    docs: [{ textId: 7, institutionId: 1, source: storedTextSource(7, TEXT, null) }],
    ownTexts: { 7: { institutionId: 1, text: TEXT, pageStarts: null } },
    knox: KNOX,
    reports: [{ textId: 7, searches: [], secondLook: null, dropped: [{ feeName: 'Stop Payment', quote: 'Stop Payment | $25.00', problems: ['the amount $26.00 is not in the quote as a dollar figure'] }] }],
    verdicts: VERDICTS,
    notFetched: [{ id: 2, reason: 'blocked_for_automation' }],
    magellanRan: true,
    ...o,
  };
}

const lineOf = (a: ReturnType<typeof auditRun>, quote: string) => a.lines.find((l) => l.quote === quote)!;

test('should_trace_each_key_line_to_the_first_step_that_lost_it', () => {
  const a = auditRun(input());
  const at = (quote: string) => [lineOf(a, quote).step, lineOf(a, quote).reason];
  assert.equal(lineOf(a, 'NSF Fee | $30.00 per item').outcome, 'matched');
  assert.deepEqual(at('Stop Payment Renewal | $15.00'), ['key', 'quote not in its own stored text']);
  assert.deepEqual(at('Person to Person Transfer | $1.00'), ['scope', 'outside the families']);
  assert.deepEqual(at('NSF Fee | $30.00'), ['magellan', 'no document stored for the institution (blocked_for_automation)']);
  assert.deepEqual(at('Notary Service | $5.00'), ['rosetta', 'name and price printed apart (columns split)']);
  assert.deepEqual(at('Check account balances | FREE'), ['knox_excerpt', 'no family word near the line, so not in the first message']);
  assert.deepEqual(at('Stop Payment | $25.00'), ['knox_read', 'dropped by the quote check: the amount $x is not in the quote as a dollar figure']);
  assert.deepEqual(at('Legal Process | $100.00'), ['knox_read', 'nothing reported on the line']);
  assert.deepEqual(at('Wire Transfer Outgoing | $20.00'), ['knox_read', 'filed under another family than the key\'s']);
  assert.equal(lineOf(a, 'Wire Transfer Outgoing | $20.00').detail, 'reader atm, key wire');
  assert.deepEqual(at("Cashier's Check | $10.00"), ['darwin', 'rejected as wrong_price']);
  assert.deepEqual(at('Overdraft Fee | $32.00'), ['deming', 'scorer: the products differ']);
  assert.equal(lineOf(a, 'Incoming wires vary by type').outcome, 'unscored');
  assert.deepEqual(a.counts, { keyLines: 12, scored: 11, matched: 1, lost: 10, unscored: 1, extras: 3 });
});

test('should_count_each_step_as_a_funnel_and_give_one_number_per_step', () => {
  const a = auditRun(input());
  assert.deepEqual(a.steps.map((s) => [s.step, s.in, s.passed, s.lost]), [
    ['scope', 11, 10, 1], ['key', 10, 9, 1], ['magellan', 9, 8, 1], ['rosetta', 8, 7, 1], ['knox_excerpt', 7, 6, 1],
    ['knox_read', 6, 3, 3], ['darwin', 3, 2, 1], ['deming', 2, 1, 1],
  ]);
  assert.deepEqual(a.headline, {
    magellanFetchCoveragePct: 88.9, rosettaTextCoveragePct: 87.5, knoxExcerptCoveragePct: 85.7, knoxReadRecallPct: 50,
    quoteCheckPassPct: 83.3, darwinKeptMatchesPct: 50, darwinRejectedExtrasPct: 0, scorerLimitLosses: 1,
    outOfScopeLines: 1, keyDefects: 1,
  });
  const read = a.steps.find((s) => s.step === 'knox_read')!;
  assert.equal(read.reasons.length, 3);
  assert.ok(read.reasons.every((r) => r.examples.length === 1 && r.examples[0].startsWith('inst 1,') && r.institutions === 1));
});

test('should_say_where_each_extra_came_from_and_what_could_have_stopped_it', () => {
  const a = auditRun(input());
  const why = Object.fromEntries(a.extras.map((e) => [e.feeName, [e.step, e.couldStop.join(','), e.reason]]));
  assert.deepEqual(why['Photo Copy'], ['knox_read', 'darwin', 'no key line on this printed line (a key omission or not a fee: needs a person)']);
  assert.deepEqual(why['Wire Transfer Outgoing'], ['knox_read', 'darwin', 'filed under another family than the key\'s']);
  assert.equal(a.extras.find((e) => e.feeName === 'Wire Transfer Outgoing')!.detail, 'reader atm, key wire');
  assert.deepEqual(why['Overdraft Fee'], ['deming', '', 'scorer: the products differ']);
});

test('should_not_check_a_key_line_against_its_own_text_when_the_run_lacks_it', () => {
  const a = auditRun(input({ ownTexts: {} }));
  // Without its own text the key line is not called the key's error; the step that lost it is named.
  assert.deepEqual([lineOf(a, 'Stop Payment Renewal | $15.00').step, lineOf(a, 'Stop Payment Renewal | $15.00').reason],
    ['magellan', 'documents stored, none prints the quote']);
  assert.match(a.notes.join(' '), /were not given/);
});

test('should_credit_the_second_look_and_the_searches_when_they_showed_the_line', () => {
  const report = { textId: 7, searches: ['balances'], secondLook: { lines: 2, added: 0 }, dropped: [] };
  const a = auditRun(input({ reports: [report] }));
  const l = lineOf(a, 'Check account balances | FREE');
  assert.equal(l.knoxExcerpt.firstMessage, false);
  assert.equal(l.knoxExcerpt.search, true);
  assert.equal(l.knoxExcerpt.secondLook, false, 'the second look shows only lines near a family word');
  assert.deepEqual([l.step, l.reason], ['knox_read', 'nothing reported on the line']);
  const legal = lineOf(a, 'Legal Process | $100.00');
  assert.equal(legal.knoxExcerpt.secondLook, true);
  assert.deepEqual([legal.step, legal.reason], ['knox_read', 'nothing reported on the line, though the second look showed it']);
});

test('should_place_a_quote_whole_with_other_marks_side_by_side_or_apart', () => {
  const page = [squashed('Escheat Fee | $2 | $2\nNotary Service\nother words here\n'.repeat(1) + 'x'.repeat(200) + '\n$9.00')];
  assert.equal(locate(page, 'Escheat Fee | $2 | $2'), 'exact');
  assert.equal(locate(page, 'Escheat Fee $2 $2'), 'near');
  assert.equal(locate(page, 'Notary Service | $9.00'), 'apart');
  assert.equal(locate(page, 'Wire Fee | $9.00'), 'none');
});

test('should_find_the_keys_own_errors_in_a_quote', () => {
  assert.ok(noFeeName('$25.00 per item'));
  assert.ok(!noFeeName('Stop Payment $25.00'));
  assert.ok(priceNotInQuote(keyLine(1, 7, 'wire', 'Outbound Wires | $35/$75', 'flat', 12)));
  assert.ok(!priceNotInQuote(keyLine(1, 7, 'notary fee', 'Notary | No Cost', 'free', null)), 'a free line is not judged by the quote check\'s words');
});

test('should_test_loan_words_only_in_the_lines_own_cell_of_a_run_on_quote', () => {
  const runOn = keyLine(1, 7, 'nsf', 'NSF Fee | $30.00 | Loan Payoff Statement | $25.00', 'flat', 30);
  assert.equal(ownCell(runOn.quote, runOn), 'NSF Fee | $30.00');
  assert.equal(outOfScope(runOn), null, 'another fee\'s loan words do not make this line out of scope');
  const loan = keyLine(1, 7, 'legal process', 'Interim statement | $2.00 | Subordination Agreement | $195.00', 'flat', 195);
  assert.equal(outOfScope(loan), 'loan, mortgage or credit-card material');
  const debit = keyLine(1, 7, 'card replacement', 'Debit or Credit Card $10.00 per card', 'flat', 10);
  assert.equal(outOfScope(debit), null, 'a debit-or-credit card is a debit card too');
  const waived = keyLine(1, 7, 'account verification', 'Verification of deposit (waived for loans) $10.00', 'flat', 10);
  assert.equal(outOfScope(waived), null, 'a loan named only in the conditions');
});

test('should_say_nothing_reported_when_knox_read_another_fee_of_a_run_on_line', () => {
  const runOn = 'Legal Process | $100.00 | Research per hour | $30.00';
  const text = TEXT.replace('Legal Process | $100.00', runOn);
  const key = { ...KEY, lines: [keyLine(1, 7, 'legal process', runOn, 'flat', 100)] };
  const other = fee('research_copy', 'Research per hour', 'Research per hour | $30.00', 30);
  const a = auditRun(input({
    key, docs: [{ textId: 7, institutionId: 1, source: storedTextSource(7, text, null) }],
    ownTexts: { 7: { institutionId: 1, text, pageStarts: null } }, knox: [other], verdicts: [{ ...other, verdict: 'kept', reason: 'confirmed' }],
  }));
  assert.deepEqual([a.lines[0].step, a.lines[0].reason], ['knox_read', 'nothing reported on the line']);
});

test('should_write_audit_json_and_one_table_per_step', () => {
  const a = auditRun(input());
  const dir = mkdtempSync(join(tmpdir(), 'audit-'));
  const paths = writeAudit(dir, 'run-1', a);
  const md = readFileSync(paths.md, 'utf8');
  for (const step of ['Key', 'Magellan', 'Rosetta', 'Knox, excerpt', 'Knox, read', 'Darwin', 'Deming']) assert.match(md, new RegExp(`## ${step}`));
  assert.match(md, /\| knoxReadRecallPct \| 50% \|/);
  assert.match(md, /## Precision by source document \(measurement only, not a gate\)/);
  assert.match(md, /\| url \| key's own \|/);
  assert.ok(!Object.keys(a.headline).some((k) => /source/i.test(k)), 'the split is not a step number');
  assert.equal(JSON.parse(readFileSync(paths.json, 'utf8')).lines.length, 12);
  assert.equal(auditMarkdown(a, 'run-1'), md);
});

test('should_count_scope_for_every_scored_line_matched_or_not', () => {
  const lines = [keyLine(1, 7, 'other fee', 'NSF Fee | $30.00 per item', 'flat', 30), ...LINES.slice(1)];
  const a = auditRun(input({ key: { ...KEY, lines } }));
  const l = a.lines[0];
  assert.equal(l.outcome, 'matched');
  assert.equal(l.scope, 'outside the families');
  assert.deepEqual(a.steps.slice(0, 2).map((s) => [s.step, s.in, s.lost]), [['scope', 11, 2], ['key', 9, 1]]);
  assert.equal(a.headline.outOfScopeLines, 2);
});

test('should_find_a_free_lines_own_cell_by_its_free_words', () => {
  const line = keyLine(1, 7, 'notary fee', 'Wire Fee | $15.00 | Notary | Free', 'free', null);
  assert.equal(ownCell(line.quote, line), 'Notary | Free');
});

test('should_not_call_a_fee_with_another_name_a_misreading_of_the_key_line', () => {
  const other = fee('research_copy', 'Research', 'Stop Payment | $25.00', 25);
  const a = auditRun(input({ knox: [other], verdicts: [{ ...other, verdict: 'kept', reason: 'confirmed' }], reports: [{ textId: 7 }] }));
  const l = lineOf(a, 'Stop Payment | $25.00');
  assert.deepEqual([l.step, l.reason], ['knox_read', 'nothing reported on the line']);
});

// Cases from the practice key where Knox read another fee printed beside the key's line.
for (const [keyName, family, keyQuote, keyPrice, readerName, readerFamily, readerQuote, readerPrice] of [
  ['rush card', 'card_replacement', 'Emergency Card Replacement $50.00', 50, 'Replacement Debit Card', 'card_replacement', 'Replacement Debit Card $10.00', 10],
  ['early closure', 'early_closure', 'Account Reopen (within 90 days) | $10', 10, 'Account Closing (within 90 days)', 'early_closure', 'Account Closing (within 90 days) | $5', 5],
  ['ira termination', 'ira', 'IRA Early Closure (within first year) | $25.00', 25, 'HSA (Health Savings Accounts) Early Closure (within first year)', 'early_closure', 'HSA (Health Savings Accounts) Early Closure (within first year) | $25.00', 25],
  ['balance inquiry', 'atm', 'One Plus Banking.....FREE', 0, 'One Plus Banking Fax', 'research_copy', 'One Plus Banking Fax.....$1.00', 1],
  ['deposited item return', 'deposited_item_return', 'Returned Item Fee | $10/item', 10, 'Foreign Item Returned', 'deposited_item_return', 'Foreign Item Returned | $40/item', 40],
] as const) {
  test(`should_read_nothing_reported_when_knox_read_${readerName.replace(/\W+/g, '_').toLowerCase()}_not_${keyName.replace(/ /g, '_')}`, () => {
    const text = `Fee Schedule\n${keyQuote}\n${readerQuote}`;
    const other = fee(readerFamily, readerName, readerQuote, readerPrice);
    const key = { ...KEY, lines: [keyLine(1, 7, keyName, keyQuote, keyPrice ? 'flat' : 'free', keyPrice || null)] };
    const a = auditRun(input({
      key, docs: [{ textId: 7, institutionId: 1, source: storedTextSource(7, text, null) }],
      ownTexts: { 7: { institutionId: 1, text, pageStarts: null } }, knox: [other],
      verdicts: [{ ...other, verdict: 'kept', reason: 'confirmed' }], reports: [{ textId: 7 }],
    }));
    assert.equal(family.length > 0, true);
    assert.deepEqual([a.lines[0].step, a.lines[0].reason], ['knox_read', 'nothing reported on the line']);
  });
}

test('should_still_call_a_fee_of_the_same_name_in_another_family_a_misreading', () => {
  const quote = 'Returned Statement fee | $10/each';
  const text = `Fee Schedule\n${quote}`;
  const other = fee('research_copy', 'Returned Statement fee', quote, 10);
  const key = { ...KEY, lines: [keyLine(1, 7, 'paper statement', quote, 'flat', 10)] };
  const a = auditRun(input({
    key, docs: [{ textId: 7, institutionId: 1, source: storedTextSource(7, text, null) }],
    ownTexts: { 7: { institutionId: 1, text, pageStarts: null } }, knox: [other],
    verdicts: [{ ...other, verdict: 'kept', reason: 'confirmed' }], reports: [{ textId: 7 }],
  }));
  assert.deepEqual([a.lines[0].step, a.lines[0].reason], ['knox_read', 'filed under another family than the key\'s']);
});

test('should_say_which_fee_page_selection_the_first_message_was_rebuilt_with', () => {
  assert.ok(auditRun(input()).notes.some((n) => n.includes('whole documents')), 'a run before the selection: whole text');
  assert.ok(auditRun(input({ feePages: 'off' })).notes.some((n) => n.includes('whole documents')));
  assert.ok(auditRun(input({ feePages: FEE_PAGES_VERSION })).notes.some((n) => n.includes('rebuilt the same way')));
  assert.ok(auditRun(input({ feePages: 'knox-fee-pages-0' })).notes.some((n) => n.includes('may differ from what Knox was shown')));
});
