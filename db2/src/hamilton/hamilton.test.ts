import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Verdict } from '../darwin/check.ts';
import { decide, freshnessProblem, HELD_FLAGS, runBlock, sortVerdicts, type DocumentInfo } from './rule.ts';
import { diffCatalogs } from './diff.ts';
import { publishRun, runFiles, type PublishInput } from './publish.ts';
import { byFamily, byInstitution, loadLatest, loadVersion, peerMedian, peerRateMedian, readLatest } from './read.ts';

const FIXTURES = join(import.meta.dirname, 'fixtures');
const VERDICTS = JSON.parse(readFileSync(join(FIXTURES, 'verdicts.json'), 'utf8')) as Verdict[];
const DOCUMENTS = JSON.parse(readFileSync(join(FIXTURES, 'documents.json'), 'utf8')) as Record<string, DocumentInfo>;
const NOW = new Date('2026-11-30T12:00:00Z');

const run = (o: Partial<PublishInput['run']> = {}): PublishInput['run'] => ({
  runId: 'atlas-fixture-1', status: 'complete', gatesPassed: true, barPassed: true,
  startedAt: '2026-11-29T09:00:00.000Z', key: { name: 'practice-test' }, ...o,
});
const input = (o: Partial<PublishInput> = {}): PublishInput => ({
  run: run(), verdicts: VERDICTS, documents: DOCUMENTS,
  outDir: mkdtempSync(join(tmpdir(), 'hamilton-')), now: NOW, ...o,
});
const named = (name: string, institutionId?: number) =>
  VERDICTS.find((v) => v.record.feeName === name && (institutionId == null || v.record.institutionId === institutionId))!;

test('should_publish_nothing_and_say_why_when_the_run_is_not_complete_or_a_gate_failed', () => {
  for (const [o, why] of [
    [{ status: 'stopped' }, /is stopped, not complete/],
    [{ status: 'failed' }, /is failed, not complete/],
    [{ gatesPassed: false }, /did not pass its gates/],
  ] as const) {
    const i = input({ run: run(o) });
    const r = publishRun(i);
    assert.equal(r.published, false);
    assert.match((r as { why: string }).why, why);
    assert.deepEqual(readdirSync(i.outDir), []);
  }
  assert.equal(runBlock(run()), null);
});

test('should_sort_every_fee_into_dollar_rate_held_rejected_or_case_and_lose_none', () => {
  const s = sortVerdicts(VERDICTS, DOCUMENTS, NOW);
  const rejected = Object.values(s.rejectedByReason).reduce((a, n) => a + n, 0);
  assert.equal(s.fees.length + s.rates.length + s.held.length + rejected + s.caseTextFees, VERDICTS.length);
  assert.deepEqual(s.fees.map((f) => [f.institutionId, f.feeName]).sort(), [
    [100, 'Monthly Service Fee'], [100, 'NSF Fee'], [100, 'Overdraft Fee'],
    [200, 'Monthly Maintenance Fee'], [200, 'Overdraft Fee'],
  ]);
  assert.deepEqual(s.rates.map((r) => [r.feeName, r.ratePct, r.priceKind]), [['Overdraft Transfer Fee', 2, 'rate']]);
  assert.deepEqual(s.rejectedByReason, { wrong_price: 1 });
  assert.equal(s.caseTextFees, 1);
});

test('should_hold_disputed_type_and_incomplete_audience_until_james_decides', () => {
  assert.deepEqual([...HELD_FLAGS], ['disputed_type', 'incomplete_audience']);
  for (const [name, flag] of [['Paid NSF Fee', 'disputed_type'], ['Returned Item Fee', 'incomplete_audience']]) {
    const d = decide(named(name), DOCUMENTS['8'], NOW);
    assert.equal(d.kind, 'held');
    if (d.kind === 'held') {
      assert.deepEqual(d.row.reasons, [flag]);
      assert.match(d.row.note, /held until James decides/);
    }
  }
});

test('should_publish_incomplete_product_with_the_product_unknown', () => {
  const d = decide(named('Monthly Service Fee'), DOCUMENTS['7'], NOW);
  assert.equal(d.kind, 'fee');
  if (d.kind === 'fee') {
    assert.equal(d.row.product, null);
    assert.equal(d.row.flag, 'incomplete_product');
    assert.equal(d.row.fetchedAt, DOCUMENTS['7'].fetchedAt);
    assert.equal(d.row.runId, 'atlas-fixture-1');
  }
});

test('should_hold_a_fee_whose_fetch_date_is_unknown_or_over_90_days_old', () => {
  const stale = decide(named('NSF Fee', 300), DOCUMENTS['9'], NOW);
  const unknown = decide(named('NSF Fee', 400), DOCUMENTS['10'], NOW);
  assert.equal(stale.kind === 'held' && stale.row.reasons.join(), 'fetched_over_90_days');
  assert.equal(unknown.kind === 'held' && unknown.row.reasons.join(), 'fetch_date_unknown');
  assert.equal(freshnessProblem('2026-09-01T12:00:00Z', NOW), null);              // 90 days exactly
  assert.equal(freshnessProblem('2026-09-01T11:59:59Z', NOW), 'fetched_over_90_days');
  assert.equal(freshnessProblem('2026-12-25T00:00:00Z', NOW), 'fetch_date_unknown'); // in the future
  assert.equal(freshnessProblem('not a date', NOW), 'fetch_date_unknown');
});

test('should_hold_a_fee_that_passed_only_an_older_quote_check_or_whose_document_is_not_listed', () => {
  const old = decide(named('Extended Overdraft Fee'), DOCUMENTS['7'], NOW);
  assert.equal(old.kind === 'held' && old.row.reasons.join(), 'quote_check_not_current');
  const missing = decide(named('Overdraft Fee', 100), undefined, NOW);
  assert.equal(missing.kind === 'held' && missing.row.reasons.join(), 'not_on_record');
});

test('should_write_a_whole_version_with_catalogs_held_diff_summary_and_a_latest_pointer', () => {
  const i = input();
  const r = publishRun(i);
  assert.ok(r.published);
  const dir = join(i.outDir, 'atlas-fixture-1');
  assert.deepEqual(readdirSync(dir).sort(),
    ['catalog.json', 'diff.json', 'held.json', 'rate-catalog.json', 'summary.json']);
  assert.deepEqual(readdirSync(i.outDir).sort(), ['atlas-fixture-1', 'latest.json']);
  const catalog = JSON.parse(readFileSync(join(dir, 'catalog.json'), 'utf8'));
  const row = catalog.fees.find((f: { feeName: string }) => f.feeName === 'Monthly Maintenance Fee');
  assert.deepEqual(Object.keys(row).sort(), ['amountMaxUsd', 'amountUsd', 'audience', 'conditions',
    'family', 'feeName', 'fetchedAt', 'flag', 'institutionId', 'page', 'priceKind', 'product', 'quote',
    'runId', 'sourceDocumentId', 'unit']);
  assert.equal(row.amountUsd, 0);
  const held = JSON.parse(readFileSync(join(dir, 'held.json'), 'utf8'));
  assert.equal(held.held.length, 5);
  const summary = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8'));
  assert.deepEqual(summary.counts, {
    verdicts: 13, keptByDarwin: 11, rejectedByDarwin: 1, caseTextFees: 1, published: 6,
    publishedDollar: 5, publishedRate: 1, institutions: 2, held: 5,
  });
  assert.deepEqual(summary.heldByReason, {
    disputed_type: 1, incomplete_audience: 1, fetched_over_90_days: 1, fetch_date_unknown: 1,
    quote_check_not_current: 1,
  });
  assert.match(summary.note, /cutover\) is James's decision/);
  assert.equal(summary.diff.added, 6);
  assert.equal(readLatest(i.outDir)!.version, 'atlas-fixture-1');
});

test('should_never_edit_a_published_version_and_never_let_an_older_run_replace_the_latest', () => {
  const i = input();
  assert.ok(publishRun(i).published);
  const before = readFileSync(join(i.outDir, 'atlas-fixture-1', 'catalog.json'), 'utf8');
  const again = publishRun({ ...i, verdicts: VERDICTS.slice(0, 1) });
  assert.equal(again.published, false);
  assert.match((again as { why: string }).why, /already published; a version is never edited/);
  assert.equal(readFileSync(join(i.outDir, 'atlas-fixture-1', 'catalog.json'), 'utf8'), before);
  const older = publishRun({ ...i, run: run({ runId: 'atlas-older', startedAt: '2026-11-01T00:00:00Z' }) });
  assert.equal(older.published, false);
  assert.match((older as { why: string }).why, /started before the latest published run/);
  assert.equal(readLatest(i.outDir)!.version, 'atlas-fixture-1');
});

test('should_not_write_an_empty_version_so_the_latest_stays', () => {
  const i = input();
  assert.ok(publishRun(i).published);
  const onlyHeld = VERDICTS.filter((v) => v.record.institutionId === 300);
  const r = publishRun({ ...i, verdicts: onlyHeld, run: run({ runId: 'atlas-fixture-2', startedAt: '2026-11-30T00:00:00Z' }) });
  assert.equal(r.published, false);
  assert.match((r as { why: string }).why, /an empty version is not written/);
  assert.equal(existsSync(join(i.outDir, 'atlas-fixture-2')), false);
  assert.equal(readLatest(i.outDir)!.version, 'atlas-fixture-1');
});

test('should_diff_a_new_version_against_the_last_one_published', () => {
  const i = input();
  assert.ok(publishRun(i).published);
  const next = VERDICTS
    .filter((v) => v.record.feeName !== 'NSF Fee' || v.record.institutionId !== 100)
    .map((v) => (v.record.feeName === 'Overdraft Fee' && v.record.institutionId === 200
      ? { ...v, record: { ...v.record, amountUsd: 36, quote: 'Overdraft Fee $36.00' } } : v));
  next.push({ ...named('NSF Fee', 100), record: { ...named('NSF Fee', 100).record, feeName: 'Returned Check Fee' } });
  const r = publishRun({ ...i, verdicts: next, run: run({ runId: 'atlas-fixture-2', startedAt: '2026-11-30T00:00:00Z' }) });
  assert.ok(r.published);
  if (!r.published) return;
  assert.equal(r.diff.previousVersion, 'atlas-fixture-1');
  assert.deepEqual(r.diff.added.map((e) => [e.institutionId, e.feeName, e.price]), [[100, 'Returned Check Fee', '$30.00']]);
  assert.deepEqual(r.diff.removed.map((e) => [e.institutionId, e.feeName, e.price]), [[100, 'NSF Fee', '$30.00']]);
  assert.deepEqual(r.diff.priceChanged.map((e) => [e.institutionId, e.feeName, e.before, e.after]),
    [[200, 'Overdraft Fee', '$35.00', '$36.00']]);
  assert.equal(r.diff.unchanged, 4);
  assert.equal(readLatest(i.outDir)!.version, 'atlas-fixture-2');
  // The first version is still there, as it was.
  assert.equal(loadVersion(i.outDir, 'atlas-fixture-1').fees.length, 5);
});

test('should_not_count_two_same_priced_rows_of_one_fee_as_a_change', () => {
  const s = sortVerdicts(VERDICTS, DOCUMENTS, NOW);
  const twice = { fees: [...s.fees, s.fees[0]], rates: s.rates };
  const d = diffCatalogs({ version: 'v1', ...twice }, twice);
  assert.deepEqual([d.added.length, d.removed.length, d.priceChanged.length, d.unchanged], [0, 0, 0, 7]);
});

test('should_read_the_latest_catalog_by_institution_family_and_peer_median', () => {
  const i = input();
  assert.equal(loadLatest(i.outDir), null);
  assert.ok(publishRun(i).published);
  const c = loadLatest(i.outDir)!;
  assert.equal(c.version, 'atlas-fixture-1');
  assert.deepEqual(byInstitution(c, 100).fees.map((f) => f.feeName).sort(),
    ['Monthly Service Fee', 'NSF Fee', 'Overdraft Fee']);
  assert.equal(byInstitution(c, 100).rates.length, 1);
  assert.equal(byFamily(c, 'overdraft').fees.length, 2);
  assert.deepEqual(peerMedian(c, 'overdraft'),
    [{ family: 'overdraft', unit: 'per_item', median: 33.5, fees: 2, institutions: 2 }]);
  // A free fee counts as $0; a monthly fee is never pooled with a per-item fee.
  assert.deepEqual(peerMedian(c, 'monthly_maintenance'),
    [{ family: 'monthly_maintenance', unit: 'per_month', median: 5, fees: 2, institutions: 2 }]);
  assert.deepEqual(peerMedian(c, 'overdraft', { institutionIds: [200] }).map((m) => m.median), [35]);
  assert.deepEqual(peerRateMedian(c, 'overdraft').map((m) => m.median), [2]);
  assert.deepEqual(peerMedian(c, 'no_such_family'), []);
});

test('should_publish_from_a_run_record_with_the_cli_and_refuse_a_failed_run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hamilton-cli-'));
  // The CLI judges freshness against today, so the documents are dated yesterday here.
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const docs = Object.fromEntries(Object.entries(DOCUMENTS)
    .map(([id, d]) => [id, { ...d, fetchedAt: d.fetchedAt && yesterday }]));
  writeFileSync(join(dir, 'documents.json'), JSON.stringify(docs));
  const record = (status: string) => ({
    runId: `atlas-cli-${status}`, status, gatesPassed: true, barPassed: true,
    startedAt: new Date().toISOString(), key: { name: 'practice-test' },
    stages: [
      { name: 'rosetta', outputs: { documents: join(dir, 'documents.json') } },
      { name: 'darwin', outputs: { verdicts: join(FIXTURES, 'verdicts.json') } },
    ],
  });
  const cli = join(import.meta.dirname, 'cli.ts');
  const runCli = (status: string) => {
    const path = join(dir, `${status}.json`);
    writeFileSync(path, JSON.stringify(record(status)));
    return spawnSync(process.execPath, [cli, '--run', path, '--out', join(dir, 'hamilton')], { encoding: 'utf8' });
  };
  const failed = runCli('failed');
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /nothing published: run atlas-cli-failed is failed/);
  assert.equal(existsSync(join(dir, 'hamilton')), false);
  const ok = runCli('complete');
  assert.equal(ok.status, 0, ok.stderr);
  // Six as in the fixture run, plus the fee fetched over 90 days ago, now dated yesterday.
  assert.match(ok.stdout, /published 6 dollar and 1 rate fees for 3 institutions; held 4/);
  assert.match(ok.stdout, /James's decision/);
  assert.equal(readLatest(join(dir, 'hamilton'))!.version, 'atlas-cli-complete');
  assert.deepEqual(runFiles({ stages: [] }).problems,
    ['the run record names no Darwin verdicts file', 'the run record names no document list file']);
});
