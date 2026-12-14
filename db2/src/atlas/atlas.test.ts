import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TransportError, type Transport, type TransportRequest } from '../model/wrapper.ts';
import { FileLedger } from '../model/file-ledger.ts';
import type { KeyFile, KeyLine } from '../deming/key-file.ts';
import type { Case } from '../deming/casebook.ts';
import {
  CAP_USD, PAUSE_AT_USD, cycleClient, readCasebook, refuseSealedKey, refuseSealedPath, runCycle, type CycleInput,
} from './cycle.ts';
import { checkInstitutionList, fileIdOf, magellanStage } from './fetch.ts';
import { loadSuppliedFiles } from './supplied.ts';
import { sha256 } from '../magellan/store.ts';
import { fakeWeb } from '../magellan/fakes.test.ts';
import { checkGates, drops, inputKind, issueDrafts, previousRun, stepDrops } from './gates.ts';
import { FILE_ID_BASE, type RunRecord, type ScoreSummary, type StoredText } from './record.ts';
import { feeRowHash } from '../knox/reprints.ts';

const TEXT = 'Account Services\nNSF Fee $32.00 per item\nOverdraft Fee $32.00 per item';
const TEXTS: Record<string, StoredText> = {
  7: { institutionId: 100, text: TEXT, pageStarts: null, fetchedAt: '2026-11-20T00:00:00Z' },
  8: { institutionId: 200, text: TEXT, pageStarts: null, fetchedAt: '2026-11-20T00:00:00Z' },
};
const PRICES = { m: { inputPerMillion: 2, outputPerMillion: 10 } }; // $0.003 per fake call
const CALL_USD = 0.003;

const knoxFee = (family: string, name: string) => ({
  family, feeName: name, quote: `${name} $32.00 per item`, page: null, priceKind: 'flat',
  amountUsd: 32, unit: 'per_item', audience: 'consumer',
});
const KNOX_REPLY = JSON.stringify({
  action: 'submit', fees: [knoxFee('nsf', 'NSF Fee'), knoxFee('overdraft', 'Overdraft Fee')],
});
const kept = (id: number) => ({ id, verdict: 'kept', reason: 'confirmed', note: 'named on the line' });
const keepAll = JSON.stringify({ action: 'verdicts', verdicts: [kept(1), kept(2)] });

function line(institutionId: number, textId: number, name: string, amountUsd = 32): KeyLine {
  return {
    institutionId, textId, page: null, quote: `${name} $${amountUsd.toFixed(2)} per item`,
    feeName: name, priceKind: 'flat', amountUsd, amountMaxUsd: null, ratePct: null, unit: 'per_item',
    conditions: null, product: null, audience: 'consumer', recordedBy: 'test',
  };
}
function key(extra: KeyLine[] = []): KeyFile {
  const inst = (id: number, textId: number) => ({
    institutionId: id, name: `Institution ${id}`, charter: 'bank' as const, drawRank: null,
    documents: [{ textId, sourceDocumentId: textId, url: '', textSha: null, fetchedAt: null }],
    notes: null,
  });
  return {
    name: 'practice-test', kind: 'dev', status: 'drafting', drawSeed: null, drawRule: 'test key',
    institutions: [inst(100, 7), inst(200, 8)],
    lines: [
      line(100, 7, 'NSF Fee'), line(100, 7, 'Overdraft Fee'),
      line(200, 8, 'NSF Fee'), line(200, 8, 'Overdraft Fee'), ...extra,
    ],
    confirmations: [],
  };
}

/** A fake model: Knox and Darwin each get their own canned reply. No network, no spend. */
function fakeTransport(opts: { darwin?: string; knoxFails?: number; accountLimit?: boolean; differentConditions?: boolean } = {}) {
  const requests: TransportRequest[] = [];
  let knoxCalls = 0, magellanCalls = 0;
  const transport: Transport = async (r) => {
    requests.push(r);
    if (r.system.startsWith('You are Magellan')) {
      const text = JSON.stringify(magellanCalls++ ? { action: 'done', note: 'stored' }
        : { action: 'store', docs: [{ n: 1, contentKind: 'consumer_fee_schedule', role: 'primary' }] });
      return { text, usage: { inputTokens: 1000, outputTokens: 100 } };
    }
    if (opts.accountLimit) throw new TransportError('provider error 400', { status: 400, accountLimit: true });
    const isKnox = r.system.startsWith('You are Knox');
    if (isKnox && ++knoxCalls <= (opts.knoxFails ?? 0)) {
      throw new TransportError('bad request', { status: 400 });
    }
    const completion = isKnox && r.messages[0].content.includes('<known>');
    const batch = completion ? JSON.parse(/<lines>\n([^]*?)\n<\/lines>/.exec(r.messages[0].content)![1]) : [];
    const reply = opts.differentConditions && knoxCalls === 1 ? JSON.stringify({ action: 'submit', fees: JSON.parse(KNOX_REPLY).fees.map((f: object) => ({ ...f, conditions: 'Services subject to approval' })) }) : KNOX_REPLY;
    const text = completion ? JSON.stringify({ action: 'add', fees: [], reviews: batch.map((l: { id: string; text: string }) => ({ lineId: l.id, decision: 'covered', quote: l.text, reason: 'Same source fee already in the passed list', feeIds: [l.text.startsWith('NSF') ? 'kept:0' : 'kept:1'] })) }) : isKnox ? reply : (opts.darwin ?? keepAll);
    return { text, usage: { inputTokens: 1000, outputTokens: 100 } };
  };
  return { transport, requests };
}

const T0 = new Date('2026-11-30T00:00:00Z');
let tick = 0;
const now = () => new Date(T0.getTime() + 1000 * tick++);

interface SetupOptions {
  differentConditions?: boolean;
  accountLimit?: boolean;
  outDir?: string;
  budget?: number;
  darwin?: string;
  k?: KeyFile;
  texts?: Record<string, StoredText>;
  spentBefore?: number;
  knoxFails?: number;
}

function setup(o: SetupOptions = {}) {
  const outDir = o.outDir ?? mkdtempSync(join(tmpdir(), 'atlas-'));
  const ledgerPath = join(outDir, 'ledger.jsonl');
  if (o.spentBefore) {
    const entry = {
      time: T0.toISOString(), agent: 'knox', runId: 'old', model: 'm', inputTokens: 0, outputTokens: 0,
      costUsd: o.spentBefore, outcome: 'ok', note: '',
    };
    writeFileSync(ledgerPath, `${JSON.stringify(entry)}\n`);
  }
  const ledger = new FileLedger(ledgerPath);
  const fake = fakeTransport({ darwin: o.darwin, knoxFails: o.knoxFails, accountLimit: o.accountLimit, differentConditions: o.differentConditions });
  const budget = o.budget ?? 5;
  const client = cycleClient({ transport: fake.transport, prices: PRICES, ledger, budgetUsd: budget, now });
  const input: CycleInput = {
    runId: `atlas-test-${tick++}`, outDir, publishDir: join(outDir, 'hamilton'), client, ledger, model: 'm', cycleBudgetUsd: budget,
    texts: o.texts ?? TEXTS, textsPath: 'texts.json', key: o.k ?? key(), keyPath: 'practice-key.json', now,
  };
  return { input, ledger, ledgerPath, outDir, requests: fake.requests };
}

const stage = (r: RunRecord, name: string) => r.stages.find((s) => s.name === name)!;
const hasDraft = (r: RunRecord, ending: string) => r.issues.some((p) => p.endsWith(ending));

test('should_persist_thin_reprint_receipts_separately_and_keep_one_report_row_per_real_document', async () => {
  const withContext = { ...TEXTS[7], text: `Services subject to approval\n${TEXT}` };
  const { input, ledger } = setup({ differentConditions: true, texts: { 7: withContext, 90: { ...withContext } } });
  const { record } = await runCycle(input); ledger.release();
  const s = stage(record, 'knox');
  const report = JSON.parse(readFileSync(s.outputs.report, 'utf8'));
  assert.deepEqual(report.documents.map((d: { textId: number }) => d.textId).sort((a: number, b: number) => a - b), [7, 90]);
  assert.equal(report.documents.length, 2);
  const receipts = JSON.parse(readFileSync(s.outputs.reconciliation, 'utf8'));
  assert.equal(receipts.flatMap((r: { duplicates: unknown[] }) => r.duplicates).length, 2);
  assert.ok(receipts.every((r: any) => !('records' in r)));
  assert.ok(receipts[0].duplicates.every((d: any) => d.dropped.sourceDocumentId === 90
    && d.kept.sourceDocumentId === 7 && /^[a-f0-9]{64}$/.test(d.dropped.rowSha256)));
  const records = JSON.parse(readFileSync(s.outputs.records, 'utf8'));
  assert.ok(receipts[0].duplicates.every((d: any) => records.some((r: any) => feeRowHash({ record: r.record, family: r.family }) === d.kept.rowSha256)));
});

test('should_run_every_stage_and_write_one_run_record_when_all_goes_well', async () => {
  const { input, ledger, ledgerPath } = setup();
  const { record, recordPath } = await runCycle(input);
  ledger.release();
  assert.equal(record.status, 'complete');
  assert.deepEqual(record.stages.map((s) => [s.name, s.status]), [
    ['magellan', 'skipped'], ['rosetta', 'ok'], ['knox', 'ok'], ['darwin', 'ok'],
    ['deming', 'ok'], ['audit', 'ok'], ['casebook', 'skipped'], ['hamilton', 'ok'],
  ]);
  // Deming's step audit ran after the score: one number per step, and its files in the run folder.
  // This key names its lines in free words, not a family's key names, so every line is out of scope.
  assert.equal(record.steps!.outOfScopeLines, 4);
  assert.equal(record.steps!.keyDefects, 0);
  assert.ok(existsSync(stage(record, 'audit').outputs.md));
  assert.deepEqual(record.comparison.stepDrops, []);
  assert.equal(stage(record, 'hamilton').counts.published, 4);
  assert.ok(existsSync(join(stage(record, 'hamilton').outputs.version, 'catalog.json')));
  assert.equal(stage(record, 'knox').counts.feesKept, 4);
  assert.equal(stage(record, 'knox').counts.notReadNoPrices, 0);
  assert.equal(record.versions.knoxFeePages, 'knox-fee-pages-2');
  const knoxReport = JSON.parse(readFileSync(stage(record, 'knox').outputs.report, 'utf8'));
  assert.equal(knoxReport.feePages, 'knox-fee-pages-2');
  assert.ok(knoxReport.documents.every((d: { selection?: { linesIn: number } }) => d.selection && d.selection.linesIn > 0));
  assert.equal(stage(record, 'darwin').counts.kept, 4);
  assert.equal(record.score.final!.precision, 1);
  assert.equal(record.score.final!.recall, 1);
  assert.equal(record.score.final!.coverage, 1);
  // The split by source document is measured beside the score; the gates read only the headline.
  const split = record.score.allSources!.bySource!;
  assert.equal(split.url.own.fees + split.url.other.fees, record.score.allSources!.readerFees);
  // Schedules first: each institution has one unlabelled text here, so it publishes from it as a
  // fee page; nothing is set aside and no key line is left out.
  assert.equal(record.versions.publishSources, 'publish-sources-1');
  assert.equal(record.publishSources!.institutions, 2);
  assert.equal(record.publishSources!.fromPages, 2);
  assert.equal(record.publishSources!.setAside, 0);
  assert.equal(record.publishSources!.keyLinesLeftOut, 0);
  assert.equal(record.score.allSources!.readerFees, record.score.final!.readerFees);
  const chosen = JSON.parse(readFileSync(record.publishSources!.chosen, 'utf8'));
  assert.deepEqual(chosen.map((m: { documents: number[] }) => m.documents), [[7], [8]]);
  assert.deepEqual(JSON.parse(readFileSync(record.publishSources!.setAsideFile, 'utf8')), []);
  assert.deepEqual(record.gates.map((g) => g.metric), ['precision', 'recall', 'coverage']);
  assert.ok(Object.keys(record.steps!).every((k) => !/source|own/i.test(k)), 'the split is not a step number');
  assert.ok(record.gatesPassed);
  assert.ok(record.barPassed);
  assert.deepEqual(record.issues, []);
  // Spend per stage adds up to the cycle's spend, and all of it is in the one ledger.
  const perStage = record.stages.reduce((s, x) => s + x.spendUsd, 0);
  assert.ok(Math.abs(perStage - record.budget.spentUsd) < 1e-9);
  assert.ok(Math.abs(record.budget.spentUsd - 6 * CALL_USD) < 1e-9);
  const agents = readFileSync(ledgerPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l).agent);
  assert.deepEqual([...new Set(agents)].sort(), ['darwin', 'knox']);
  assert.deepEqual(JSON.parse(readFileSync(recordPath, 'utf8')).runId, record.runId);
  for (const path of Object.values(stage(record, 'darwin').outputs)) assert.ok(existsSync(path));
});

test('should_write_a_gate_issue_draft_when_recall_is_under_the_gate', async () => {
  const monthly = [line(100, 7, 'Monthly maintenance fee', 10), line(200, 8, 'Monthly maintenance fee', 10)];
  const { input, ledger } = setup({ k: key(monthly) });
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(record.status, 'complete');
  assert.equal(record.gatesPassed, false);
  assert.deepEqual(record.gates.map((g) => [g.metric, g.pass]),
    [['precision', true], ['recall', false], ['coverage', true]]);
  assert.equal(record.issues.length, 1);
  const draft = readFileSync(record.issues[0], 'utf8');
  assert.match(draft.split('\n')[0], /^# Atlas: recall under the gate/);
  assert.match(draft, /recall: 66\.7% against a gate of 85\.0%: FAIL/);
  assert.equal(stage(record, 'hamilton').status, 'skipped');
  assert.match(stage(record, 'hamilton').note, /did not pass its gates/);
  assert.equal(existsSync(join(input.publishDir, 'latest.json')), false);
});

test('should_flag_a_drop_of_more_than_one_point_against_the_previous_run', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'atlas-'));
  const first = setup({ outDir });
  const a = await runCycle(first.input);
  first.ledger.release();
  const rejectOd = JSON.stringify({ action: 'verdicts', verdicts: [
    kept(1), { id: 2, verdict: 'rejected', reason: 'wrong_fee_type', note: 'test' },
  ] });
  const second = setup({ outDir, darwin: rejectOd });
  const { record } = await runCycle(second.input);
  second.ledger.release();
  assert.equal(record.comparison.previousRunId, a.record.runId);
  assert.deepEqual(record.comparison.drops.map((d) => [d.metric, d.points]), [['recall', 50]]);
  assert.equal(record.barPassed, false);
  assert.ok(hasDraft(record, '-score-dropped.md'));
  assert.equal(stage(record, 'darwin').counts.reason_wrong_fee_type, 2);
});

test('should_stop_cleanly_and_say_where_when_the_pause_point_is_reached', async () => {
  // Spent before the cycle: the pause point. The first call is refused.
  const { input, ledger, requests } = setup({ spentBefore: PAUSE_AT_USD });
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(requests.length, 0);
  assert.equal(record.status, 'stopped');
  assert.equal(record.stoppedAt!.stage, 'knox');
  assert.equal(record.stoppedAt!.reason, 'pause');
  assert.equal(stage(record, 'knox').status, 'stopped');
  assert.equal(stage(record, 'knox').counts.notRead, 0, 'a stop is not a reader failure');
  assert.equal(stage(record, 'knox').counts.notReached, 2);
  assert.deepEqual(['darwin', 'deming'].map((n) => stage(record, n).status), ['skipped', 'skipped']);
  assert.equal(record.score.final, null);
  assert.ok(hasDraft(record, '-knox-stopped.md'));
  assert.ok(!hasDraft(record, '-gates-failed.md'), 'no gate draft when there is no score');
});

test('should_stop_and_say_so_when_the_provider_account_limit_is_reached', async () => {
  const { input, ledger } = setup({ accountLimit: true });
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(record.status, 'stopped');
  assert.equal(record.stoppedAt!.reason, 'provider_limit');
  assert.equal(stage(record, 'knox').counts.notRead, 0, 'a stop is not a reader failure');
  const draft = readFileSync(record.issues.find((p) => p.endsWith('-knox-stopped.md'))!, 'utf8');
  assert.match(draft, /usage limit/);
  assert.match(draft, /provider console/);
  assert.doesNotMatch(draft, /pause point/);
});

test('should_stop_in_darwin_at_the_cycle_budget_and_give_every_fee_a_verdict', async () => {
  const { input, ledger } = setup({ budget: 0.010 });
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(record.stoppedAt!.stage, 'darwin');
  assert.equal(stage(record, 'knox').status, 'ok');
  assert.equal(stage(record, 'darwin').status, 'stopped');
  assert.equal(stage(record, 'darwin').counts.verdicts, 4, 'every fee in gets a verdict');
  assert.equal(stage(record, 'darwin').counts.reason_not_checked, 4);
  const inFlight = 2 * CALL_USD;
  assert.ok(record.budget.spentUsd <= 0.010 + inFlight + 1e-9, 'only calls already sent can pass the budget');
  assert.equal(record.budget.capUsd, CAP_USD);
});

test('should_record_each_failure_and_carry_on_when_a_document_cannot_be_read', async () => {
  const texts = { ...TEXTS, 9: { institutionId: 300 } as unknown as StoredText };
  const { input, ledger } = setup({ texts, knoxFails: 1 });
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(record.status, 'failed');
  assert.equal(stage(record, 'rosetta').status, 'failed');
  assert.match(stage(record, 'rosetta').failures[0].detail, /not a stored text/);
  assert.equal(stage(record, 'knox').status, 'failed');
  assert.equal(stage(record, 'knox').counts.notRead, 1);
  assert.match(stage(record, 'knox').failures[0].detail, /ModelCallError/);
  assert.equal(stage(record, 'deming').status, 'ok');
  assert.ok(hasDraft(record, '-rosetta-failed.md'));
  assert.ok(hasDraft(record, '-knox-failed.md'));
});

test('should_keep_real_errors_as_failures_and_list_them_in_the_stop_draft', async () => {
  const texts = { ...TEXTS, 9: { institutionId: 300, text: TEXT, pageStarts: null } };
  const { input, ledger } = setup({ texts, knoxFails: 1, budget: 0.010 });
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(stage(record, 'knox').status, 'failed');
  assert.equal(stage(record, 'knox').counts.notRead, 1);
  assert.equal(record.stoppedAt!.stage, 'darwin');
  const darwin = stage(record, 'darwin');
  assert.equal(darwin.status, 'stopped');
  assert.ok(darwin.failures.length > 0, 'Darwin notes after the stop are kept');
  const draft = readFileSync(record.issues.find((p) => p.endsWith('-darwin-stopped.md'))!, 'utf8');
  assert.match(draft, /What had already gone wrong in darwin/);
  assert.match(draft, /A person decides whether to raise the pause point\./);
  assert.ok(hasDraft(record, '-knox-failed.md'));
});

test('should_refuse_the_sealed_key_and_the_private_folder', async () => {
  assert.throws(() => refuseSealedPath('/Users/someone/Code/private/key.json'), /only the practice key/);
  assert.throws(() => refuseSealedPath('/data/sealed-key.json'), /only the practice key/);
  refuseSealedPath('/tmp/practice-key.json');
  assert.throws(() => refuseSealedKey({ ...key(), kind: 'sealed' }), /kind "sealed"/);
  const { input, ledger, requests } = setup({ k: { ...key(), kind: 'sealed', drawSeed: 's' } });
  await assert.rejects(runCycle(input), /only the practice key/);
  ledger.release();
  assert.equal(requests.length, 0);
});

test('should_refuse_a_cycle_budget_above_the_pause_point', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlas-'));
  const ledger = new FileLedger(join(dir, 'ledger.jsonl'));
  const transport = fakeTransport().transport;
  assert.throws(() => cycleClient({ transport, prices: PRICES, ledger, budgetUsd: PAUSE_AT_USD + 50, now }), new RegExp(`at most \\$${PAUSE_AT_USD}`));
  ledger.release();
});

const CASE_TEXT = 'Fee schedule\nNSF Fee $32.00 per item\nWire transfer $25.00';
function caseOf(id: string, textId: number, outcome: 'present' | 'absent', institutionId = textId): Case {
  const present = outcome === 'present';
  return {
    id, causedBy: 'knox', cause: 'test',
    confirmed: { how: 'person', by: 'test', on: '2026-11-30', record: 'test' },
    text: { institutionId, textId, page: null, excerpt: CASE_TEXT, from: 'stored text' },
    expect: [{
      outcome, feeName: 'NSF Fee', quote: 'NSF Fee $32.00 per item', priceKind: present ? 'flat' : null,
      amountUsd: present ? 32 : null, amountMaxUsd: null, ratePct: null, product: null, audience: null,
      unit: null, family: 'nsf',
    }],
  } as Case;
}

test('should_read_the_casebook_texts_in_the_same_cycle_and_check_every_case', async () => {
  const { input, ledger } = setup();
  const cases = [caseOf('C1-kept', 900000010, 'present'), caseOf('C2-not-kept', 900000011, 'absent')];
  input.casebook = { cases, problems: [] };
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(stage(record, 'rosetta').counts.converted, 4);
  const cb = stage(record, 'casebook');
  assert.equal(cb.status, 'failed');
  assert.deepEqual(cb.counts, { cases: 2, passed: 1, failed: 1 });
  assert.equal(cb.failures[0].item, 'case C2-not-kept');
  assert.equal(record.score.final!.readerFees, 4, 'fees from case texts are not scored');
  const read = (name: string) => JSON.parse(readFileSync(stage(record, name.split('-')[0]).outputs[
    name.includes('case') ? 'caseFees' : 'fees'], 'utf8')).length;
  const files = ['knox-fees', 'knox-case-fees', 'darwin-fees', 'darwin-case-fees'];
  assert.deepEqual(files.map(read), [4, 2, 4, 2]);
  assert.ok(hasDraft(record, '-casebook-failed.md'));
});

test('should_fail_the_casebook_stage_when_the_casebook_is_empty_or_missing', async () => {
  const empty = setup();
  empty.input.casebook = { cases: [], problems: [] };
  const a = await runCycle(empty.input);
  empty.ledger.release();
  assert.equal(stage(a.record, 'casebook').status, 'failed');
  assert.match(stage(a.record, 'casebook').failures[0].detail, /holds no cases/);

  const missing = setup();
  missing.input.casebook = readCasebook(join(missing.outDir, 'no-such-folder'), missing.outDir);
  const notAFolder = readCasebook(missing.ledgerPath, missing.outDir);
  assert.match(notAFolder.problems[0], /could not be read|does not exist/);
  const b = await runCycle(missing.input);
  missing.ledger.release();
  assert.equal(b.record.status, 'failed');
  assert.equal(stage(b.record, 'casebook').status, 'failed');
  assert.ok(existsSync(join(missing.outDir, 'runs', `${b.record.runId}.json`)));
});

test('should_fail_the_casebook_stage_when_the_case_files_have_problems', async () => {
  const { input, ledger } = setup();
  const problems = ['C1.json: no confirmation'];
  input.casebook = { cases: [caseOf('C1', 900000010, 'present')], problems };
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(stage(record, 'casebook').status, 'failed');
  assert.equal(stage(record, 'rosetta').counts.converted, 2, 'a broken casebook adds no texts');
});

const fileDoc = (sourceDocumentId: number, institutionId: number, filePath: string) =>
  ({ sourceDocumentId, institutionId, filePath, format: 'text_pdf' as const });

test('should_check_a_case_on_a_practice_text_against_the_practice_read', async () => {
  const { input, ledger } = setup();
  input.casebook = { cases: [caseOf('C1', 7, 'present', 100)], problems: [] };
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(stage(record, 'rosetta').status, 'ok', 'no duplicate: the case text is not added');
  assert.equal(stage(record, 'rosetta').counts.converted, 2);
  assert.deepEqual(stage(record, 'casebook').counts, { cases: 1, passed: 1, failed: 0 });
});

test('should_fail_rosetta_when_one_id_names_two_documents_and_read_only_the_first', async () => {
  const { input, ledger } = setup();
  input.fetch = async () => ({
    files: [fileDoc(8, 200, join(input.outDir, 'x.pdf'))],
    counts: {}, failures: [], stoppedBy: null, outputs: {},
  });
  const { record } = await runCycle(input);
  ledger.release();
  const r = stage(record, 'rosetta');
  assert.equal(r.status, 'failed');
  assert.equal(r.counts.duplicateIds, 1);
  assert.equal(r.counts.converted, 2);
  assert.ok(r.failures.every((f) => /used twice/.test(f.detail)));
});

test('should_feed_the_fetch_slot_files_to_rosetta', async () => {
  const { input, ledger } = setup();
  input.fetch = async () => ({
    files: [fileDoc(11, 100, join(input.outDir, 'missing.pdf'))],
    counts: { institutions: 1 }, failures: [], stoppedBy: null, outputs: {},
  });
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(stage(record, 'magellan').status, 'ok');
  assert.equal(stage(record, 'rosetta').counts.notConverted, 1);
  assert.ok(hasDraft(record, '-rosetta-failed.md'));
});

test('should_refuse_a_sealed_key_path_before_making_any_folder', async () => {
  const { input, ledger, outDir } = setup();
  input.keyPath = '/Users/someone/Code/private/key.json';
  input.outDir = join(outDir, 'fresh');
  await assert.rejects(runCycle(input), /only the practice key/);
  ledger.release();
  assert.equal(existsSync(input.outDir), false);
});

test('should_compare_only_with_complete_scored_runs_on_the_same_key', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlas-'));
  const runs = join(dir, 'runs');
  mkdirSync(runs);
  const s = (precision: number): ScoreSummary => ({
    precision, recall: 0.9, coverage: 1, precisionInterval: null, recallInterval: null, keyLines: 1,
    readerFees: 1, matched: 1, wrongPrice: 0, extra: 0, missed: 0, covered: 1, institutions: 1,
  });
  type Final = ScoreSummary | null;
  const write = (runId: string, name: string, at: string, final: Final, status = 'complete') =>
    writeFileSync(join(runs, `${runId}.json`),
      JSON.stringify({ runId, status, finishedAt: at, key: { name }, score: { knox: null, final } }));
  write('a', 'practice-test', '2026-11-01', s(0.9));
  write('b', 'practice-test', '2026-11-08', s(0.95));
  write('c', 'other-key', '2026-11-09', s(0.5));
  write('d', 'practice-test', '2026-11-10', null);
  writeFileSync(join(runs, 'e.json'), '{ not json');
  write('f', 'practice-test', '2026-11-11', s(0.99), 'failed');
  assert.equal(previousRun(runs, 'practice-test', 'now')!.runId, 'b');
  assert.deepEqual(drops(s(0.95), s(0.945)), []);
  assert.deepEqual(drops(s(0.95), s(0.93)).map((d) => d.points), [2]);
  assert.ok(checkGates(null).every((g) => !g.pass));
});

test('should_flag_a_step_number_that_drops_by_more_than_one_point_and_ignore_counts', async () => {
  const before = { knoxReadRecallPct: 95, rosettaTextCoveragePct: 99.6, keySideErrors: 200, magellanFetchCoveragePct: null };
  const now = { knoxReadRecallPct: 93.5, rosettaTextCoveragePct: 98.8, keySideErrors: 300, magellanFetchCoveragePct: 80 };
  assert.deepEqual(stepDrops(before, now), [{ step: 'knoxReadRecallPct', previous: 95, now: 93.5, points: 1.5 }]);
  assert.deepEqual(stepDrops(null, now), [], 'an older run with no step numbers is not compared');
  // A run whose step dropped gets an issue draft naming the step.
  const { input, ledger } = setup();
  const { record } = await runCycle(input);
  ledger.release();
  record.comparison.stepDrops = stepDrops(before, now);
  const draft = issueDrafts(record, 'run.json').find((d) => d.slug === 'step-dropped')!;
  assert.match(draft.title, /knoxReadRecallPct/);
  assert.match(draft.body, /95% to 93.5%, down 1.5 points/);
});

test('should_compare_step_numbers_only_with_a_run_of_the_same_input_kind', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'atlas-'));
  const runs = join(outDir, 'runs');
  mkdirSync(runs, { recursive: true });
  // An earlier complete run on Magellan's files, with much higher step numbers: not compared.
  const magellanRun = {
    runId: 'm', status: 'complete', finishedAt: '2026-11-01', key: { name: 'practice-test' }, score: { knox: null, final: { precision: 1 } },
    versions: { publishSources: 'publish-sources-1' },
    stages: [{ name: 'magellan', status: 'ok' }], steps: { knoxReadRecallPct: 100, rosettaTextCoveragePct: 100 },
  };
  writeFileSync(join(runs, 'm.json'), JSON.stringify(magellanRun));
  assert.equal(inputKind(magellanRun as never), 'magellan_files');
  const { input, ledger } = setup({ outDir });
  input.key = { ...input.key, lines: [...input.key.lines, line(100, 7, 'Stop Payment Fee', 99)] };
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(record.comparison.previousRunId, 'm', 'the score is still compared with the last run');
  assert.equal(record.comparison.stepsComparedWith, null);
  assert.deepEqual(record.comparison.stepDrops, []);
});

test('should_record_an_audit_failure_without_failing_the_run_or_blocking_hamilton', async () => {
  const { input, ledger } = setup();
  input.keyTexts = { 7: { institutionId: 100, text: null as unknown as string, pageStarts: null } };
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(stage(record, 'audit').status, 'failed');
  assert.equal(record.status, 'complete');
  assert.equal(stage(record, 'hamilton').status, 'ok');
  assert.ok(hasDraft(record, '-audit-failed.md'), 'the failure is recorded as an issue draft');
});

const SITE = 'https://site.example';
const FEES_PAGE = '<html><body><p>Account Services</p><p>NSF Fee $32.00 per item</p></body></html>';
const siteWeb = () => fakeWeb({ [`${SITE}/`]: `<a href="/fees">Schedule of Fees</a>`, [`${SITE}/fees`]: FEES_PAGE });
const inst = (id: number) => ({ id, name: `Institution ${id}`, homeUrl: `${SITE}/` });

test('should_run_magellan_on_an_institution_list_and_hand_its_stored_files_to_rosetta', async () => {
  const web = siteWeb();
  const { input, ledger, outDir } = setup();
  input.fetch = magellanStage({
    list: [inst(100)], outDir: join(outDir, 'magellan'), contact: 'ops@example.test',
    http: web.http, clock: { now: web.now, sleep: web.sleep },
  });
  const { record } = await runCycle(input);
  ledger.release();
  const m = stage(record, 'magellan');
  assert.equal(m.status, 'ok', JSON.stringify(m.failures));
  assert.equal(m.counts.files, 1);
  assert.ok(existsSync(m.outputs.state) && existsSync(m.outputs.run));
  const [file] = JSON.parse(readFileSync(m.outputs.files, 'utf8'));
  assert.equal(file.sourceDocumentId, fileIdOf(100, sha256(Buffer.from(FEES_PAGE))));
  // Magellan's label rides along, so Hamilton's schedules rule can tell a schedule from a page.
  assert.equal(file.role, 'primary');
  const documents = JSON.parse(readFileSync(stage(record, 'rosetta').outputs.documents, 'utf8'));
  assert.equal(documents[file.sourceDocumentId].role, 'primary');
  assert.equal(stage(record, 'rosetta').counts.converted, 3);
  assert.ok(m.spendUsd > 0, 'Magellan spends through the same wrapper and ledger');
  assert.ok(web.requests.every((q) => /contact ops@example\.test/.test(q.headers['user-agent'])));
  assert.deepEqual(checkInstitutionList([{ id: 'x' }]),
    ['1 entries need a whole-number id, a name and a homeUrl']);
});

test('should_refuse_to_build_the_magellan_stage_without_a_contact', () => {
  const web = siteWeb();
  assert.throws(() => magellanStage({ list: [inst(100)], outDir: tmpdir(), contact: '  ', http: web.http }),
    /needs a contact/);
  assert.equal(web.requests.length, 0);
});

test('should_give_file_ids_by_institution_and_keep_text_ids_below_the_file_range', async () => {
  const sha = sha256(Buffer.from(FEES_PAGE));
  assert.equal(fileIdOf(100, sha), fileIdOf(100, sha), 'the same file keeps its id');
  assert.notEqual(fileIdOf(100, sha), fileIdOf(200, sha), 'the same bytes for two institutions get two ids');
  assert.ok(fileIdOf(100, sha) >= FILE_ID_BASE && Number.isSafeInteger(fileIdOf(100, sha)));

  const texts = { ...TEXTS, [FILE_ID_BASE + 5]: { institutionId: 100, text: TEXT, pageStarts: null } };
  const { input, ledger } = setup({ texts });
  const { record } = await runCycle(input);
  ledger.release();
  const r = stage(record, 'rosetta');
  assert.equal(r.status, 'failed');
  assert.equal(r.counts.converted, 2);
  assert.match(r.failures[0].detail, /stored-file range/);
});

test('should_stop_in_magellan_at_the_pause_and_send_nothing_after_the_refusal', async () => {
  const web = siteWeb();
  const { input, ledger, outDir, requests } = setup({ spentBefore: PAUSE_AT_USD });
  let webAtRefusal: number | null = null;
  const record0 = ledger.record.bind(ledger);
  ledger.record = (e) => {
    if (e.outcome.startsWith('refused')) webAtRefusal ??= web.requests.length;
    record0(e);
  };
  input.fetch = magellanStage({
    list: [inst(100), inst(200)], outDir: join(outDir, 'magellan'), contact: 'ops@example.test',
    http: web.http, clock: { now: web.now, sleep: web.sleep },
  });
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(record.status, 'stopped');
  assert.equal(record.stoppedAt!.stage, 'magellan');
  assert.equal(record.stoppedAt!.reason, 'pause');
  assert.equal(stage(record, 'magellan').status, 'stopped');
  assert.deepEqual(['rosetta', 'knox', 'darwin', 'deming', 'casebook'].map((n) => stage(record, n).status),
    ['skipped', 'skipped', 'skipped', 'skipped', 'skipped']);
  assert.notEqual(webAtRefusal, null, 'the wrapper refused a Magellan call');
  assert.equal(web.requests.length, webAtRefusal, 'no page was fetched after the refusal');
  assert.equal(requests.length, 0, 'no model request was sent');
  assert.ok(hasDraft(record, '-magellan-stopped.md'));
});

test('should_score_only_practice_texts_even_when_a_case_text_names_a_key_institution', async () => {
  const k = key([line(300, 900000010, 'NSF Fee')]);
  k.institutions.push({ ...k.institutions[0], institutionId: 300, name: 'Institution 300',
    documents: [{
      textId: 900000010, sourceDocumentId: 900000010, url: '', textSha: null, fetchedAt: null,
    }] });
  const { input, ledger } = setup({ k });
  input.casebook = { cases: [caseOf('C1', 900000010, 'present', 300)], problems: [] };
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(stage(record, 'casebook').counts.passed, 1, 'the case text was read');
  assert.equal(record.score.final!.covered, 2, 'its fee is not counted for institution 300');
  assert.equal(record.score.final!.readerFees, 4);
});

test('should_skip_hamilton_with_the_reason_and_list_the_refusal_when_a_version_is_refused', async () => {
  const { input, ledger } = setup();
  // A version published earlier holds a third fee for institution 100 that this run does not read.
  const row = (feeName: string, family: string, amountUsd: number) => ({
    institutionId: 100, family, feeName, priceKind: 'flat', amountUsd, amountMaxUsd: null,
    unit: 'per_item', product: null, conditions: null, audience: 'consumer',
    quote: `${feeName} $${amountUsd.toFixed(2)} per item`, sourceDocumentId: 7, page: null,
    fetchedAt: '2026-11-20T00:00:00Z', runId: 'atlas-earlier', flag: null,
  });
  const old = join(input.publishDir, 'atlas-earlier');
  mkdirSync(old, { recursive: true });
  const fees = [row('NSF Fee', 'nsf', 32), row('Overdraft Fee', 'overdraft', 32), row('Stop Payment Fee', 'stop_payment', 30)];
  writeFileSync(join(old, 'catalog.json'), JSON.stringify({ version: 'atlas-earlier', publishedAt: '', fees }));
  writeFileSync(join(old, 'rate-catalog.json'), JSON.stringify({ version: 'atlas-earlier', publishedAt: '', rates: [] }));
  writeFileSync(join(input.publishDir, 'latest.json'), JSON.stringify({
    version: 'atlas-earlier', path: 'atlas-earlier', publishedAt: '', runStartedAt: '2026-11-01T00:00:00Z',
  }));
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(record.status, 'complete');
  assert.ok(record.gatesPassed);
  const h = stage(record, 'hamilton');
  assert.equal(h.status, 'skipped');
  assert.match(h.note, /nothing published: .* 100 \(1 of 3 removed, 2 left\).*James decides/);
  assert.ok(existsSync(h.outputs.refused));
  const refused = JSON.parse(readFileSync(h.outputs.refused, 'utf8'));
  assert.deepEqual(refused.institutions[0].removed.map((e: { feeName: string }) => e.feeName), ['Stop Payment Fee']);
  assert.equal(JSON.parse(readFileSync(join(input.publishDir, 'latest.json'), 'utf8')).version, 'atlas-earlier');
});

test('should_run_a_whole_key_with_every_family_and_record_its_lines_by_family', async () => {
  const whole = key([
    line(100, 7, 'nsf'), line(100, 7, 'safe deposit box', 40), line(200, 8, 'wire domestic outgoing', 25),
    line(200, 8, 'stop payment', 30), line(200, 8, 'other lending fee', 20),
  ]);
  const { input, ledger } = setup({ k: { ...whole, name: 'practice-whole' } });
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(record.status, 'complete');
  assert.equal(record.key!.lines, 9);
  assert.deepEqual(record.key!.linesByFamily, { outside: 5, nsf: 1, safe_deposit_box: 1, wire: 1, stop_payment: 1 });
  assert.equal(record.score.final!.keyLines, 9);

  const three = setup({ k: { ...key([line(100, 7, 'monthly maintenance', 10)]), name: 'practice-three' } });
  const r3 = await runCycle(three.input);
  three.ledger.release();
  assert.equal(r3.record.status, 'complete', 'a three-family key still runs');
  assert.equal(r3.record.key!.linesByFamily.monthly_maintenance, 1);
});

// ---------- person-supplied files (src/atlas/supplied.ts) ----------

const SUPPLIED_LIST = [{ id: 200, name: 'Institution 200', homeUrl: 'https://www.bank200.test/' }];

test('should_read_person_supplied_files_like_fetched_files_and_label_them_in_the_run_record', async () => {
  const { input, ledger, outDir } = setup({ texts: { 7: TEXTS[7] } });
  const dir = join(outDir, 'supplied');
  mkdirSync(join(dir, '200'), { recursive: true });
  const page = `<html><body><p>${TEXT.replace(/\n/g, '</p><p>')}</p></body></html>`;
  writeFileSync(join(dir, '200', 'fee-schedule.html'), page);
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify([{ institutionId: 200, file: 'fee-schedule.html',
    sourceUrl: 'https://bank200.test/fees', obtainedAt: '2026-11-25' }]));
  input.supplied = loadSuppliedFiles(dir, T0, SUPPLIED_LIST);
  const { record } = await runCycle(input);
  ledger.release();
  const r = stage(record, 'rosetta');
  assert.equal(r.status, 'ok', JSON.stringify(r.failures));
  assert.equal(r.counts.personSupplied, 1);
  assert.equal(r.inputs.suppliedFiles, 1);
  const id = fileIdOf(200, sha256(Buffer.from(page)));
  const documents = JSON.parse(readFileSync(r.outputs.documents, 'utf8'));
  assert.deepEqual(documents[id], { institutionId: 200, fetchedAt: '2026-11-25T00:00:00.000Z', origin: 'person_supplied', format: 'web_page' });
  const [listed] = JSON.parse(readFileSync(r.outputs.suppliedFiles, 'utf8'));
  assert.equal(listed.sourceUrl, 'https://bank200.test/fees');
  // Read, checked, scored and published like any fetched document: no special trust, no extra step.
  assert.equal(record.score.final!.recall, 1);
  assert.equal(stage(record, 'hamilton').counts.published, 4);
  const catalog = JSON.parse(readFileSync(join(stage(record, 'hamilton').outputs.version, 'catalog.json'), 'utf8'));
  const rows = (Array.isArray(catalog) ? catalog : catalog.fees ?? catalog.rows) as { institutionId: number; sourceDocumentId: number }[];
  assert.ok(rows.some((f) => f.institutionId === 200 && f.sourceDocumentId === id));
});

test('should_fail_rosetta_and_name_each_supplied_file_that_has_no_source_or_date', async () => {
  const { input, ledger, outDir } = setup();
  const dir = join(outDir, 'supplied');
  mkdirSync(join(dir, '200'), { recursive: true });
  writeFileSync(join(dir, '200', 'unlisted.pdf'), 'x');
  writeFileSync(join(dir, '200', 'cdn.html'), `<p>${TEXT}</p>`);
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify([{ institutionId: 200, file: 'cdn.html',
    sourceUrl: 'https://docs-cdn.test/bank200/fees', obtainedAt: '2026-11-25' }]));
  input.supplied = loadSuppliedFiles(dir, T0, SUPPLIED_LIST);
  const { record } = await runCycle(input);
  ledger.release();
  const r = stage(record, 'rosetta');
  assert.equal(r.status, 'failed');
  assert.equal(r.counts.suppliedNotRead, 1);
  assert.match(r.failures[0].detail, /not in manifest\.json/);
  // An off-site source is read, and the mismatch is in the run record for a person to confirm.
  assert.equal(r.counts.personSupplied, 1);
  assert.equal(r.counts.suppliedSourceOffSite, 1);
  assert.match(r.note, /docs-cdn\.test is not on the institution's site \(bank200\.test\)/);
});
