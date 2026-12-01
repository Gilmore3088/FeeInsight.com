import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { casebookTexts, fixtureLines, loadCasebook, validateCase, validateIndex, type Case, type Expectation } from './casebook.ts';
import { checkCase, checkCasebook, loadDarwinRun, loadKnoxRun, type OutputFee, type RunOutput } from './casebook-check.ts';
import { createModelClient, InMemoryLedger, type Transport } from '../model/wrapper.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { institutionRecords, readDocument } from '../knox/read.ts';
import { toFeeLine } from '../fees/record.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const BOOK = join(import.meta.dirname, '..', '..', 'casebook');
const FILE = 'C0009-test.json';

const QUOTE = 'Monthly service charge | $0 | $0/$25';
const expectation = (over: Partial<Expectation> = {}): Expectation => ({
  outcome: 'present', feeName: 'Monthly service charge', quote: QUOTE, priceKind: 'flat', amountUsd: 25,
  amountMaxUsd: null, ratePct: null, product: null, audience: null, unit: null, family: null, ...over,
});
const aCase = (over: Partial<Case> = {}): Case => ({
  id: 'C0009-test', causedBy: 'knox', cause: 'a test',
  text: { institutionId: 42, textId: 7, page: null, excerpt: `Account Fees\n${QUOTE}`, from: 'stored text' },
  expect: [expectation()],
  confirmed: { how: 'person', by: 'James', on: '2026-11-30', record: 'a review note' },
  ...over,
});
const onText = (textId: number) => aCase({ text: { ...aCase().text, textId } });
const fee = (over: Partial<OutputFee> = {}): OutputFee => ({
  institutionId: 42, textId: 7, feeName: 'Monthly service charge', quote: QUOTE, priceKind: 'flat', amountUsd: 25,
  amountMaxUsd: null, ratePct: null, unit: 'per_month', product: null, audience: 'consumer', ...over,
});
const run = (kept: OutputFee[], over: Partial<RunOutput> = {}): RunOutput => ({ kept, rejected: [], read: new Set([7]), ...over });
const fixtureText = (over: object = {}) => ({ institutionId: 900000009, textId: 900000009, page: null, excerpt: QUOTE, from: 'fixture: db2/src/knox/knox.test.ts', ...over });

test('should_find_the_seed_casebook_valid', () => {
  const book = loadCasebook(BOOK, ROOT);
  assert.deepEqual(book.problems, []);
  assert.ok(book.cases.length >= 2);
});

test('should_accept_a_well_formed_case', () => {
  assert.deepEqual(validateCase(aCase(), FILE, ROOT), []);
  assert.deepEqual(validateCase(aCase({ text: fixtureText() }), FILE, ROOT), []);
});

test('should_reject_a_price_that_is_not_printed_in_the_quote', () => {
  const p = validateCase(aCase({ expect: [expectation({ amountUsd: 35 })] }), FILE, ROOT);
  assert.ok(p.some((x) => /\$35 is not printed in the quote/.test(x)), p.join('; '));
});

test('should_reject_a_family_that_is_not_on_the_family_list', () => {
  const p = validateCase(aCase({ expect: [expectation({ family: 'wires' })] }), FILE, ROOT);
  assert.ok(p.some((x) => /family "wires" is not on the family list/.test(x)));
  assert.deepEqual(validateCase(aCase({ expect: [expectation({ family: 'nsf' })] }), FILE, ROOT), []);
});

test('should_reject_a_quote_that_is_not_in_the_excerpt', () => {
  const p = validateCase(aCase({ expect: [expectation({ quote: 'NSF fee $25.00' })] }), FILE, ROOT);
  assert.ok(p.some((x) => /not in the excerpt/.test(x)));
});

test('should_reject_a_case_with_no_excerpt', () => {
  const p = validateCase(aCase({ text: { ...aCase().text, excerpt: null as unknown as string } }), FILE, ROOT);
  assert.ok(p.some((x) => /excerpt is missing/.test(x)));
});

test('should_reject_a_bad_id_an_unknown_agent_and_a_model_as_the_person_who_confirmed', () => {
  const p = validateCase(aCase({
    id: 'case-1', causedBy: 'hamilton' as Case['causedBy'],
    confirmed: { how: 'person', by: 'Claude session', on: '2026-11-30', record: 'x' },
  }), FILE, ROOT);
  assert.ok(p.some((x) => /look like C0001/.test(x)));
  assert.ok(p.some((x) => /does not match the file name/.test(x)));
  assert.ok(p.some((x) => /must be one of magellan/.test(x)));
  assert.ok(p.some((x) => /a model cannot/.test(x)));
});

test('should_take_fixture_lines_split_at_breaks_written_newlines_and_html_tags', () => {
  const lines = fixtureLines("const T = 'Head\\nNSF Fee $32.00 per item\\nTail';\n<p>Dormant fee $3.00</p>");
  assert.ok(lines.has('NSF Fee $32.00 per item'));
  assert.ok(lines.has('Dormant fee $3.00'));
  assert.ok(!lines.has('NSF Fee'));
});

test('should_reject_fixture_text_that_is_not_a_whole_fixture_line', () => {
  const missing = validateCase(aCase({ text: fixtureText({ excerpt: `${QUOTE}\nWire fee $99.00` }) }), FILE, ROOT);
  assert.deepEqual(missing, ['the excerpt line "Wire fee $99.00" is not a whole line of the fixture']);
  const part = validateCase(aCase({ text: fixtureText({ excerpt: 'Monthly service charge | $0' }), expect: [expectation({ quote: 'Monthly service charge | $0', priceKind: 'free', amountUsd: null })] }), FILE, ROOT);
  assert.ok(part.some((x) => /not a whole line/.test(x)));
  const short = validateCase(aCase({ text: fixtureText({ excerpt: `$5\n${QUOTE}` }) }), FILE, ROOT);
  assert.ok(short.some((x) => /shorter than 8 characters/.test(x)));
  const low = validateCase(aCase({ text: fixtureText({ institutionId: 42 }) }), FILE, ROOT);
  assert.ok(low.some((x) => /fixture text uses ids from/.test(x)));
});

test('should_refuse_a_fixture_path_outside_the_repo', () => {
  for (const from of ['fixture: ../etc/passwd', 'fixture: /etc/passwd', 'fixture: db2/../../outside.txt']) {
    const p = validateCase(aCase({ text: fixtureText({ from }) }), FILE, ROOT);
    assert.ok(p.some((x) => /outside the repo/.test(x)), `${from}: ${p.join('; ')}`);
  }
});

test('should_require_a_price_kind_for_a_fee_that_must_be_present', () => {
  const p = validateCase(aCase({ expect: [expectation({ priceKind: null, amountUsd: null })] }), FILE, ROOT);
  assert.ok(p.some((x) => /needs its price kind/.test(x)));
});

test('should_keep_every_listed_case_and_never_reuse_a_number', () => {
  const cases = [aCase({ id: 'C0001-a' }), aCase({ id: 'C0002-b' })];
  assert.deepEqual(validateIndex({ ids: ['C0001-a', 'C0002-b'] }, cases), []);
  assert.match(validateIndex({ ids: ['C0001-a', 'C0002-b', 'C0003-gone'] }, cases).join(), /C0003-gone is listed .* its file is missing/);
  assert.match(validateIndex({ ids: ['C0001-a'] }, cases).join(), /C0002-b is not listed/);
  assert.match(validateIndex({ ids: ['C0002-b', 'C0002-c'] }, []).join(), /numbers must rise/);
  assert.match(validateIndex([], cases).join(), /must hold/);
});

test('should_fail_the_casebook_when_a_listed_case_file_is_missing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'casebook-'));
  mkdirSync(join(dir, 'book'));
  writeFileSync(join(dir, 'book', 'INDEX.json'), JSON.stringify({ ids: ['C0001-gone'] }));
  assert.match(loadCasebook(join(dir, 'book'), ROOT).problems.join(), /C0001-gone is listed/);
  writeFileSync(join(dir, 'book', 'INDEX.json'), '{');
  assert.match(loadCasebook(join(dir, 'book'), ROOT).problems.join(), /INDEX.json: not valid JSON/);
});

test('should_pass_present_when_the_fee_is_kept_at_that_price', () => {
  assert.deepEqual(checkCase(aCase(), run([fee()])), { id: 'C0009-test', pass: true, reasons: [] });
});

test('should_match_by_text_not_by_institution', () => {
  const otherText = run([fee({ textId: 8 })], { read: new Set([7, 8]) });
  assert.match(checkCase(aCase(), otherText).reasons[0], /no kept fee like it/);
  const absent = aCase({ expect: [expectation({ outcome: 'absent' })] });
  assert.equal(checkCase(absent, otherText).pass, true);
  assert.match(checkCase(aCase(), run([fee()], { read: new Set([8]) })).reasons[0], /did not read this text/);
});

test('should_fail_present_and_say_what_was_kept_instead', () => {
  const r = checkCase(aCase(), run([fee({ priceKind: 'range', amountUsd: 0, amountMaxUsd: 25 })]));
  assert.equal(r.pass, false);
  assert.match(r.reasons[0], /kept instead "Monthly service charge" \$0 to \$25/);
  assert.match(checkCase(aCase(), run([])).reasons[0], /no kept fee like it/);
});

test('should_check_product_audience_unit_and_family_only_when_the_case_sets_them', () => {
  const c = aCase({ expect: [expectation({ product: 'Premier Checking', family: 'monthly_maintenance' })] });
  assert.equal(checkCase(c, run([fee({ product: 'Premier Checking', family: 'monthly_maintenance' })])).pass, true);
  const wrong = checkCase(c, run([fee({ product: 'Premier Checking', family: 'overdraft', audience: 'business' })]));
  assert.match(wrong.reasons[0], /\[family overdraft\]/);
  assert.equal(checkCase(aCase(), run([fee({ audience: 'business' })])).pass, true);
  // A fee for a product that shares no word is not the same fee (the scorer's rule).
  assert.match(checkCase(c, run([fee({ product: 'Basic Savings', family: 'monthly_maintenance' })])).reasons[0], /no kept fee like it/);
});

test('should_fail_absent_when_the_wrong_fee_is_kept_and_pass_when_it_is_not', () => {
  const c = aCase({ expect: [expectation({ outcome: 'absent', priceKind: 'range', amountUsd: 0, amountMaxUsd: 25 })] });
  assert.equal(checkCase(c, run([fee()])).pass, true);
  assert.match(checkCase(c, run([fee({ priceKind: 'range', amountUsd: 0, amountMaxUsd: 25 })])).reasons[0], /kept "Monthly service charge" \$0 to \$25/);
});

test('should_not_pass_a_family_case_when_the_run_does_not_say_the_family', () => {
  const c = aCase({ expect: [expectation({ outcome: 'absent', priceKind: null, amountUsd: null, family: 'monthly_maintenance' })] });
  assert.match(checkCase(c, run([fee()])).reasons[0], /does not say which family/);
  assert.equal(checkCase(c, run([fee({ family: 'monthly_maintenance' })])).pass, false);
  assert.equal(checkCase(c, run([fee({ family: 'overdraft' })])).pass, true);
});

test('should_fail_a_case_whose_text_the_run_did_not_read', () => {
  assert.match(checkCase(aCase(), run([], { read: new Set([1]) })).reasons[0], /did not read this text/);
  assert.match(checkCase(aCase(), run([], { read: null })).reasons[0], /give its report/);
});

test('should_pass_rejected_only_when_the_fee_was_looked_at_and_turned_down', () => {
  const c = aCase({ expect: [expectation({ outcome: 'rejected', priceKind: null, amountUsd: null })] });
  const turnedDown = { textId: 7, feeName: 'Monthly service charge', quote: QUOTE, problems: ['x'] };
  assert.equal(checkCase(c, run([], { rejected: [turnedDown] })).pass, true);
  assert.match(checkCase(c, run([], { rejected: [{ ...turnedDown, textId: 8 }] })).reasons[0], /never looked at/);
  assert.match(checkCase(c, run([])).reasons[0], /never looked at/);
  assert.equal(checkCase(c, run([fee()], { rejected: [turnedDown] })).pass, false);
});

test('should_count_passes_and_failures', () => {
  const { passed, failed } = checkCasebook([aCase(), aCase({ id: 'C0010-other', text: { ...aCase().text, textId: 9 } })], run([fee()]));
  assert.deepEqual([passed, failed], [1, 1]);
});

const record = (over: object = {}) => ({
  institutionId: 42, sourceDocumentId: 7, page: null, quote: QUOTE, feeName: 'Monthly service charge', category: null,
  priceKind: 'flat', amountUsd: 25, amountMaxUsd: null, ratePct: null, unit: 'per_month', conditions: null, product: null,
  audience: 'consumer', documentDate: null, readAt: '2026-11-30T00:00:00Z', runId: 'r', status: 'checked',
  withdrawalReason: null, quoteCheckedAt: '2026-11-30T00:00:00Z', quoteCheckVersion: 'quote-check-5', ...over,
});

test('should_read_knox_records_with_their_text_and_family_and_its_report', () => {
  const dir = mkdtempSync(join(tmpdir(), 'casebook-'));
  writeFileSync(join(dir, 'records.json'), JSON.stringify([{ family: 'monthly_maintenance', record: record() }]));
  writeFileSync(join(dir, 'report.json'), JSON.stringify({ documents: [
    { textId: 7, institutionId: 42, note: 'submitted', dropped: [{ feeName: 'NSF', quote: 'NSF $5', problems: ['p'] }] },
    { textId: 8, institutionId: 42, note: 'not read: the run budget of $1 is spent' },
  ] }));
  const r = loadKnoxRun(join(dir, 'records.json'), join(dir, 'report.json'));
  assert.deepEqual(r.kept.map((f) => [f.textId, f.family, f.amountUsd]), [[7, 'monthly_maintenance', 25]]);
  assert.deepEqual([...r.read!], [7]);
  assert.deepEqual(r.rejected, [{ feeName: 'NSF', quote: 'NSF $5', problems: ['p'], textId: 7 }]);
  assert.equal(loadKnoxRun(join(dir, 'records.json'), null).read, null);
});

test('should_refuse_knox_plain_fees_file_since_it_names_no_text', () => {
  const dir = mkdtempSync(join(tmpdir(), 'casebook-'));
  writeFileSync(join(dir, 'fees.json'), JSON.stringify([toFeeLine(record() as never)]));
  assert.throws(() => loadKnoxRun(join(dir, 'fees.json'), null), /records file/);
});

test('should_read_darwin_verdicts_as_kept_rejected_or_never_checked', () => {
  const dir = mkdtempSync(join(tmpdir(), 'casebook-'));
  const v = (verdict: string, reason: string, over: object = {}) => ({ family: 'monthly_maintenance', record: record(over), verdict, reason, note: 'n', correction: null });
  writeFileSync(join(dir, 'v.json'), JSON.stringify([
    v('kept', 'confirmed'),
    v('rejected', 'wrong_price', { sourceDocumentId: 8, feeName: 'Dormant account fee', quote: 'Dormant account fee $3.00 per month', amountUsd: 3 }),
    v('rejected', 'not_checked', { sourceDocumentId: 9 }),
    v('rejected', 'no_stored_text', { sourceDocumentId: 9 }),
  ]));
  const r = loadDarwinRun(join(dir, 'v.json'), null);
  assert.deepEqual(r.kept.map((f) => [f.textId, f.family]), [[7, 'monthly_maintenance']]);
  assert.deepEqual(r.rejected.map((x) => [x.textId, x.problems[0]]), [[8, 'wrong_price: n']]);
  assert.deepEqual([...r.read!], [7, 8]);
  assert.deepEqual([...r.unchecked!], [9]);

  const rejectedCase = aCase({ text: { ...aCase().text, textId: 8 }, expect: [expectation({ outcome: 'rejected', feeName: 'Dormant account fee', quote: 'Dormant account fee $3.00 per month', priceKind: null, amountUsd: null })] });
  assert.equal(checkCase(rejectedCase, r).pass, true);
  assert.equal(checkCase(aCase(), r).pass, true);
  const never = checkCase(onText(9), { ...r, read: new Set([9]) });
  assert.match(never.reasons[0], /never checked/);
});

// Knox's own plain code on the casebook's texts, with a scripted model in place of a real one:
// no model call, no spending. It shows the checker catches the mistake and passes the fix.
async function knoxOn(c: Case, submitted: object[]) {
  const transport: Transport = async () => ({ text: JSON.stringify({ action: 'submit', fees: submitted }), usage: { inputTokens: 1, outputTokens: 1 } });
  const client = createModelClient({ transport, prices: { m: { inputPerMillion: 1, outputPerMillion: 1 } }, capUsd: 1, pauseAtUsd: 1, ledger: new InMemoryLedger(), now: () => new Date(0) });
  const t = casebookTexts([c])[c.text.textId];
  const r = await readDocument({ client, model: 'm', runId: 'r', institutionId: t.institutionId, sourceDocumentId: c.text.textId, source: storedTextSource(c.text.textId, t.text, null), now: () => new Date(0) });
  const kept = institutionRecords([r]).map(({ record: x, family }) => ({ ...toFeeLine(x), textId: x.sourceDocumentId, family }));
  return run(kept, { read: new Set([c.text.textId]) });
}

test('should_pass_the_slash_cell_case_on_knox_output_once_the_slash_is_split', async () => {
  const c = loadCasebook(BOOK, ROOT).cases.find((x) => x.id === 'C0001-slash-cell-is-two-prices')!;
  const asRange = { family: 'monthly_maintenance', feeName: 'Monthly service charge', quote: QUOTE, page: null, priceKind: 'range', amountUsd: 0, amountMaxUsd: 25, unit: 'per_month', audience: 'consumer' };
  assert.equal(checkCase(c, await knoxOn(c, [asRange])).pass, true);
  const flatOnly = { ...asRange, priceKind: 'flat', amountUsd: 25, amountMaxUsd: null };
  assert.equal(checkCase(c, await knoxOn(c, [flatOnly])).pass, false);
});

test('should_fail_the_dormant_case_when_knox_files_it_as_monthly_maintenance_or_reads_nothing', async () => {
  const c = loadCasebook(BOOK, ROOT).cases.find((x) => x.id === 'C0002-dormant-fee-is-not-monthly-maintenance')!;
  const monthly = { family: 'monthly_maintenance', feeName: 'Monthly service fee', quote: 'Monthly service fee $10.00', page: null, priceKind: 'flat', amountUsd: 10, unit: 'per_month', audience: 'consumer' };
  const dormant = { ...monthly, feeName: 'Dormant account fee', quote: 'Dormant account fee $3.00 per month', amountUsd: 3 };
  assert.equal(checkCase(c, await knoxOn(c, [monthly, dormant])).pass, false);
  assert.equal(checkCase(c, await knoxOn(c, [monthly])).pass, true);
  assert.equal(checkCase(c, await knoxOn(c, [])).pass, false);
});
