import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TransportError, type Transport, type TransportRequest } from '../model/wrapper.ts';
import { FileLedger } from '../model/file-ledger.ts';
import type { KeyFile, KeyLine } from '../deming/key-file.ts';
import { CAP_USD, cycleClient, refuseSealedKey, refuseSealedPath, runCycle, type CycleInput } from './cycle.ts';
import { checkGates, drops, previousRun } from './gates.ts';
import type { CasebookRun, RunRecord, ScoreSummary, StoredText } from './record.ts';

const TEXT = 'Account Services\nNSF Fee $32.00 per item\nOverdraft Fee $32.00 per item\nSafe deposit box $40.00';
const TEXTS: Record<string, StoredText> = {
  7: { institutionId: 100, text: TEXT, pageStarts: null },
  8: { institutionId: 200, text: TEXT, pageStarts: null },
};
const PRICES = { m: { inputPerMillion: 2, outputPerMillion: 10 } }; // $0.003 per fake call

const knoxFee = (family: string, name: string) => ({
  family, feeName: name, quote: `${name} $32.00 per item`, page: null, priceKind: 'flat', amountUsd: 32, unit: 'per_item', audience: 'consumer',
});
const KNOX_REPLY = JSON.stringify({ action: 'submit', fees: [knoxFee('nsf', 'NSF Fee'), knoxFee('overdraft', 'Overdraft Fee')] });
const keepAll = JSON.stringify({ action: 'verdicts', verdicts: [1, 2].map((id) => ({ id, verdict: 'kept', reason: 'confirmed', note: 'named on the line' })) });

function line(institutionId: number, textId: number, name: string, amountUsd = 32): KeyLine {
  return {
    institutionId, textId, page: null, quote: `${name} $${amountUsd.toFixed(2)} per item`, feeName: name, priceKind: 'flat',
    amountUsd, amountMaxUsd: null, ratePct: null, unit: 'per_item', conditions: null, product: null, audience: 'consumer', recordedBy: 'test',
  };
}
function key(extra: KeyLine[] = []): KeyFile {
  const inst = (id: number, textId: number) => ({
    institutionId: id, name: `Institution ${id}`, charter: 'bank' as const, drawRank: null,
    documents: [{ textId, sourceDocumentId: textId, url: '', textSha: null, fetchedAt: null }], notes: null,
  });
  return {
    name: 'practice-test', kind: 'dev', status: 'drafting', drawSeed: null, drawRule: 'test key',
    institutions: [inst(100, 7), inst(200, 8)],
    lines: [line(100, 7, 'NSF Fee'), line(100, 7, 'Overdraft Fee'), line(200, 8, 'NSF Fee'), line(200, 8, 'Overdraft Fee'), ...extra],
    confirmations: [],
  };
}

/** A fake model: Knox and Darwin each get their own canned reply. No network, no spend. */
function fakeTransport(opts: { darwin?: string; knoxFails?: number } = {}) {
  const requests: TransportRequest[] = [];
  let knoxCalls = 0;
  const transport: Transport = async (r) => {
    requests.push(r);
    const isKnox = r.system.startsWith('You are Knox');
    if (isKnox && ++knoxCalls <= (opts.knoxFails ?? 0)) throw new TransportError('bad request', { status: 400 });
    return { text: isKnox ? KNOX_REPLY : (opts.darwin ?? keepAll), usage: { inputTokens: 1000, outputTokens: 100 } };
  };
  return { transport, requests };
}

const T0 = new Date('2026-11-30T00:00:00Z');
let tick = 0;
const now = () => new Date(T0.getTime() + 1000 * tick++);

function setup(o: { outDir?: string; budget?: number; darwin?: string; k?: KeyFile; texts?: Record<string, StoredText>; spentBefore?: number; knoxFails?: number } = {}) {
  const outDir = o.outDir ?? mkdtempSync(join(tmpdir(), 'atlas-'));
  const ledgerPath = join(outDir, 'ledger.jsonl');
  if (o.spentBefore) writeFileSync(ledgerPath, `${JSON.stringify({ time: T0.toISOString(), agent: 'knox', runId: 'old', model: 'm', inputTokens: 0, outputTokens: 0, costUsd: o.spentBefore, outcome: 'ok', note: '' })}\n`);
  const ledger = new FileLedger(ledgerPath);
  const fake = fakeTransport({ darwin: o.darwin, knoxFails: o.knoxFails });
  const budget = o.budget ?? 5;
  const client = cycleClient({ transport: fake.transport, prices: PRICES, ledger, budgetUsd: budget, now });
  const input: CycleInput = {
    runId: `atlas-test-${tick++}`, outDir, client, ledger, model: 'm', cycleBudgetUsd: budget, texts: o.texts ?? TEXTS,
    textsPath: 'texts.json', key: o.k ?? key(), keyPath: 'practice-key.json', now,
  };
  return { input, ledger, ledgerPath, outDir, requests: fake.requests };
}

const stage = (r: RunRecord, name: string) => r.stages.find((s) => s.name === name)!;

test('should_run_every_stage_and_write_one_run_record_when_all_goes_well', async () => {
  const { input, ledger, ledgerPath } = setup();
  const { record, recordPath } = await runCycle(input);
  ledger.release();
  assert.equal(record.status, 'complete');
  assert.deepEqual(record.stages.map((s) => [s.name, s.status]), [
    ['magellan', 'not_wired'], ['rosetta', 'ok'], ['knox', 'ok'], ['darwin', 'ok'], ['deming', 'ok'], ['casebook', 'not_wired'],
  ]);
  assert.equal(stage(record, 'knox').counts.feesKept, 4);
  assert.equal(stage(record, 'darwin').counts.kept, 4);
  assert.equal(record.score.final!.precision, 1);
  assert.equal(record.score.final!.recall, 1);
  assert.equal(record.score.final!.coverage, 1);
  assert.ok(record.gatesPassed);
  assert.deepEqual(record.issues, []);
  // Spend per stage adds up to the cycle's spend, and all of it is in the one ledger.
  const perStage = record.stages.reduce((s, x) => s + x.spendUsd, 0);
  assert.ok(Math.abs(perStage - record.budget.spentUsd) < 1e-9);
  assert.ok(Math.abs(record.budget.spentUsd - 4 * 0.003) < 1e-9);
  const agents = readFileSync(ledgerPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l).agent);
  assert.deepEqual([...new Set(agents)].sort(), ['darwin', 'knox']);
  assert.deepEqual(JSON.parse(readFileSync(recordPath, 'utf8')).runId, record.runId);
  for (const path of Object.values(stage(record, 'darwin').outputs)) assert.ok(existsSync(path));
});

test('should_write_a_gate_issue_draft_when_recall_is_under_the_gate', async () => {
  const { input, ledger } = setup({ k: key([line(100, 7, 'Monthly maintenance fee', 10), line(200, 8, 'Monthly maintenance fee', 10)]) });
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(record.status, 'complete');
  assert.equal(record.gatesPassed, false);
  assert.deepEqual(record.gates.map((g) => [g.metric, g.pass]), [['precision', true], ['recall', false], ['coverage', true]]);
  assert.equal(record.issues.length, 1);
  const draft = readFileSync(record.issues[0], 'utf8');
  assert.match(draft.split('\n')[0], /^# Atlas: recall under the gate/);
  assert.match(draft, /recall: 66\.7% against a gate of 85\.0%: FAIL/);
});

test('should_flag_a_drop_of_more_than_one_point_against_the_previous_run', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'atlas-'));
  const first = setup({ outDir });
  const a = await runCycle(first.input);
  first.ledger.release();
  const rejectOd = JSON.stringify({ action: 'verdicts', verdicts: [
    { id: 1, verdict: 'kept', reason: 'confirmed', note: '' }, { id: 2, verdict: 'rejected', reason: 'wrong_fee_type', note: 'test' },
  ] });
  const second = setup({ outDir, darwin: rejectOd });
  const { record } = await runCycle(second.input);
  second.ledger.release();
  assert.equal(record.comparison.previousRunId, a.record.runId);
  assert.deepEqual(record.comparison.drops.map((d) => [d.metric, d.points]), [['recall', 50]]);
  assert.ok(record.issues.some((p) => p.endsWith('-score-dropped.md')));
  assert.equal(stage(record, 'darwin').counts.reason_wrong_fee_type, 2);
});

test('should_stop_cleanly_and_say_where_when_the_pause_point_is_reached', async () => {
  // Spent before the cycle: $200, the pause point. The first call is refused.
  const { input, ledger, requests } = setup({ spentBefore: 200 });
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
  assert.ok(record.issues.some((p) => p.endsWith('-knox-stopped.md')));
  assert.ok(!record.issues.some((p) => p.endsWith('-gates-failed.md')), 'no gate draft when there is no score');
});

test('should_stop_in_darwin_when_the_cycle_budget_runs_out_and_reject_every_unchecked_fee_with_a_reason', async () => {
  const { input, ledger } = setup({ budget: 0.004 });
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(record.stoppedAt!.stage, 'darwin');
  assert.equal(stage(record, 'knox').status, 'ok');
  assert.equal(stage(record, 'darwin').status, 'stopped');
  assert.equal(stage(record, 'darwin').counts.verdicts, 4, 'every fee in gets a verdict');
  assert.equal(stage(record, 'darwin').counts.reason_not_checked, 4);
  assert.ok(record.budget.spentUsd <= 0.004 + 2 * 0.003 + 1e-9, 'only calls already sent can pass the budget');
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
  assert.ok(record.issues.some((p) => p.endsWith('-rosetta-failed.md')));
  assert.ok(record.issues.some((p) => p.endsWith('-knox-failed.md')));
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
  assert.throws(() => cycleClient({ transport: fakeTransport().transport, prices: PRICES, ledger, budgetUsd: 250, now }), /at most \$200/);
  ledger.release();
});

test('should_feed_the_casebook_slot_and_the_fetch_slot_when_they_are_given', async () => {
  const { input, ledger } = setup();
  let seen: CasebookRun | null = null;
  input.casebook = (run) => { seen = run; return { results: [{ id: 'C1', pass: false, reasons: ['kept the wrong price'] }], passed: 0, failed: 1 }; };
  input.fetch = async () => ({ files: [{ sourceDocumentId: 11, institutionId: 100, filePath: join(input.outDir, 'missing.pdf'), format: 'text_pdf' }], counts: { institutions: 1 }, failures: [], stoppedBy: null, outputs: {} });
  const { record } = await runCycle(input);
  ledger.release();
  assert.equal(stage(record, 'magellan').status, 'ok');
  assert.equal(stage(record, 'rosetta').counts.notConverted, 1);
  assert.equal(stage(record, 'casebook').status, 'failed');
  assert.deepEqual([...seen!.read].sort(), [100, 200]);
  assert.ok(seen!.kept.every((f) => f.family === 'nsf' || f.family === 'overdraft'));
  assert.ok(record.issues.some((p) => p.endsWith('-casebook-failed.md')));
});

test('should_compare_only_with_scored_runs_on_the_same_key_and_skip_damaged_files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlas-'));
  const runs = join(dir, 'runs');
  mkdirSync(runs);
  const s = (precision: number): ScoreSummary => ({ precision, recall: 0.9, coverage: 1, precisionInterval: null, recallInterval: null, keyLines: 1, readerFees: 1, matched: 1, wrongPrice: 0, extra: 0, missed: 0, covered: 1, institutions: 1 });
  const rec = (runId: string, name: string, finishedAt: string, final: ScoreSummary | null) => ({ runId, finishedAt, key: { name }, score: { knox: null, final } });
  writeFileSync(join(runs, 'a.json'), JSON.stringify(rec('a', 'practice-test', '2026-11-01', s(0.9))));
  writeFileSync(join(runs, 'b.json'), JSON.stringify(rec('b', 'practice-test', '2026-11-08', s(0.95))));
  writeFileSync(join(runs, 'c.json'), JSON.stringify(rec('c', 'other-key', '2026-11-09', s(0.5))));
  writeFileSync(join(runs, 'd.json'), JSON.stringify(rec('d', 'practice-test', '2026-11-10', null)));
  writeFileSync(join(runs, 'e.json'), '{ not json');
  assert.equal(previousRun(runs, 'practice-test', 'now')!.runId, 'b');
  assert.deepEqual(drops(s(0.95), s(0.945)), []);
  assert.deepEqual(drops(s(0.95), s(0.93)).map((d) => d.points), [2]);
  assert.ok(checkGates(null).every((g) => !g.pass));
});
