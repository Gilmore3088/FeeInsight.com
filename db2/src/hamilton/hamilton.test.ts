import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Verdict } from '../darwin/check.ts';
import { isFamily } from '../fees/families.ts';
import { decide, freshnessProblem, HELD_FLAGS, ocrKey, runBlock, sortVerdicts, type DocumentInfo } from './rule.ts';
import { diffCatalogs } from './diff.ts';
import { LOCK, publishRun, runFiles, type PublishInput } from './publish.ts';
import { MAX_REMOVED_SHARE } from './carry.ts';
import { APPROVALS, approvalsFor, OCR_CONFIRMATIONS, ocrConfirmationsFor, removalsHash } from './approvals.ts';
import { BREAK_LOCK, takeLock, UNREADABLE_STALE_MS } from './lock.ts';
import {
  byFamily, byInstitution, freshAt, loadLatest, loadVersion, peerMedian, peerRateMedian, readLatest,
} from './read.ts';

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

test('should_hold_disputed_type_until_james_decides_and_publish_incomplete_audience', () => {
  assert.deepEqual([...HELD_FLAGS], ['disputed_type', 'ocr_unconfirmed', 'not_a_fee_name']);
  const disputed = decide(named('Paid NSF Fee'), DOCUMENTS['8'], NOW);
  assert.equal(disputed.kind, 'held');
  if (disputed.kind === 'held') {
    assert.deepEqual(disputed.row.reasons, ['disputed_type']);
    assert.match(disputed.row.note, /held until James decides/);
  }
  // James, 2026-12-07: a schedule that does not say consumer or business applies to everyone.
  const unknown = named('Returned Item Fee');
  assert.equal(unknown.record.audience, 'unknown');
  const audience = decide({ ...unknown, reason: 'incomplete_audience' }, DOCUMENTS['8'], NOW);
  assert.equal(audience.kind, 'fee');
  if (audience.kind === 'fee') {
    assert.equal(audience.row.audience, 'unknown');
    assert.equal(audience.row.flag, 'incomplete_audience');
  }
});

test('should_hold_a_fee_from_a_scanned_page_until_a_person_confirms_it', () => {
  const v = named('Monthly Service Fee');
  const scanned: DocumentInfo = { ...DOCUMENTS['7'], ocrPages: [v.record.page ?? 1] };
  const held = decide({ ...v, record: { ...v.record, page: v.record.page ?? 1 } }, scanned, NOW);
  assert.equal(held.kind, 'held');
  if (held.kind === 'held') {
    assert.deepEqual(held.row.reasons, ['ocr_unconfirmed']);
    assert.match(held.row.note, /read from a scan \(OCR\)/);
  }
  const record = { ...v.record, page: v.record.page ?? 1 };
  assert.equal(decide({ ...v, record }, scanned, NOW, new Set([ocrKey(record)])).kind, 'fee');
  // Another page of the same document was not scanned: no hold.
  assert.equal(decide({ ...v, record }, { ...DOCUMENTS['7'], ocrPages: [record.page + 1] }, NOW).kind, 'fee');

  // The confirmations file: a good entry confirms, a bad one confirms nothing and is listed.
  const dir = mkdtempSync(join(tmpdir(), 'hamilton-ocr-'));
  const { priceKind, amountUsd, amountMaxUsd, ratePct } = record;
  writeFileSync(join(dir, OCR_CONFIRMATIONS), JSON.stringify({ confirmations: [
    { sourceDocumentId: record.sourceDocumentId, page: record.page, quote: `  ${record.quote} `, priceKind, amountUsd,
      amountMaxUsd, ratePct, confirmedBy: 'James', confirmedAt: '2026-12-01' },
    { sourceDocumentId: 5, page: 1, quote: 'x $1.00', priceKind: 'flat', amountUsd: 1 },
    { sourceDocumentId: 5, page: 1, quote: 'x $1.00', amountUsd: 1, confirmedBy: 'James', confirmedAt: '2026-12-01' },
  ] }));
  const c = ocrConfirmationsFor(dir);
  assert.ok(c.confirmed.has(ocrKey(record)));
  assert.equal(c.confirmed.size, 1);
  assert.equal(c.problems.length, 2);
  assert.match(c.problems[0], /confirmation 2 .* needs a sourceDocumentId, page, quote, priceKind/);
});

test('should_release_only_the_confirmed_price_of_a_scanned_quote_that_prints_several', () => {
  const v = named('Monthly Service Fee');
  const page = v.record.page ?? 1;
  const quote = 'Monthly service fee $10.00 or $5.00 with e-statements';
  const ten = { ...v, record: { ...v.record, page, quote, priceKind: 'flat' as const, amountUsd: 10, amountMaxUsd: null } };
  const five = { ...v, record: { ...ten.record, amountUsd: 5 } };
  const scanned: DocumentInfo = { ...DOCUMENTS['7'], ocrPages: [page] };
  const confirmed = new Set([ocrKey(ten.record)]);
  assert.notEqual(ocrKey(ten.record), ocrKey(five.record));
  assert.equal(decide(ten, scanned, NOW, confirmed).kind, 'fee');
  const still = decide(five, scanned, NOW, confirmed);
  assert.equal(still.kind, 'held');
  if (still.kind === 'held') assert.deepEqual(still.row.reasons, ['ocr_unconfirmed']);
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

test('should_publish_only_families_on_the_shared_list', () => {
  const s = sortVerdicts(VERDICTS, DOCUMENTS, NOW);
  assert.ok([...s.fees, ...s.rates].every((r) => isFamily(r.family)));
  const odd = { ...named('Overdraft Fee', 100), family: 'not_a_family' };
  const d = decide(odd, DOCUMENTS['7'], NOW);
  assert.equal(d.kind === 'held' && d.row.reasons.join(), 'family_not_on_list');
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
    publishedDollar: 5, publishedRate: 1, held: 5, heldOnOtherSource: 0, coveredInstitutions: 4, carriedForward: 0,
    expired: 0, catalogRows: 6, catalogInstitutions: 2,
  });
  assert.deepEqual(summary.heldByReason, {
    disputed_type: 2, fetched_over_90_days: 1, fetch_date_unknown: 1,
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

const LATER = '2026-11-30T00:00:00Z';
const withPrice = (v: Verdict, amountUsd: number): Verdict =>
  ({ ...v, record: { ...v.record, amountUsd, quote: `${v.record.feeName} $${amountUsd.toFixed(2)}` } });

test('should_diff_a_new_version_against_the_last_one_published', () => {
  const i = input();
  assert.ok(publishRun(i).published);
  const next = VERDICTS.map((v) => (v === named('Overdraft Fee', 200) ? withPrice(v, 36) : v));
  next.push({ ...named('NSF Fee', 100), record: { ...named('NSF Fee', 100).record, feeName: 'Returned Check Fee' } });
  const r = publishRun({ ...i, verdicts: next, run: run({ runId: 'atlas-fixture-2', startedAt: LATER }) });
  assert.ok(r.published);
  if (!r.published) return;
  assert.equal(r.diff.previousVersion, 'atlas-fixture-1');
  assert.deepEqual(r.diff.added.map((e) => [e.institutionId, e.feeName, e.price]), [[100, 'Returned Check Fee', '$30.00']]);
  assert.deepEqual(r.diff.removed, []);
  assert.deepEqual(r.diff.priceChanged.map((e) => [e.institutionId, e.feeName, e.before, e.after]),
    [[200, 'Overdraft Fee', '$35.00', '$36.00']]);
  assert.equal(r.diff.unchanged, 5);
  assert.equal(readLatest(i.outDir)!.version, 'atlas-fixture-2');
  // The first version is still there, as it was.
  assert.equal(loadVersion(i.outDir, 'atlas-fixture-1').fees.length, 5);
});

test('should_list_removed_fees_in_the_diff', () => {
  const s = sortVerdicts(VERDICTS, DOCUMENTS, NOW);
  const d = diffCatalogs({ version: 'v1', ...s }, { fees: s.fees.slice(1), rates: s.rates });
  assert.deepEqual(d.removed.map((e) => [e.institutionId, e.feeName]), [[s.fees[0].institutionId, s.fees[0].feeName]]);
});

test('should_carry_forward_the_rows_of_institutions_a_thinner_run_did_not_cover', () => {
  const i = input();
  assert.ok(publishRun(i).published);
  // The second run reads only institution 200's document.
  const docs = { 8: DOCUMENTS['8'] };
  const only200 = VERDICTS.filter((v) => v.record.institutionId === 200);
  const r = publishRun({ ...i, verdicts: only200, documents: docs, run: run({ runId: 'atlas-thin', startedAt: LATER }) });
  assert.ok(r.published);
  if (!r.published) return;
  assert.deepEqual(r.diff.removed, []);
  assert.equal(r.summary.counts.carriedForward, 4);
  assert.equal(r.summary.counts.coveredInstitutions, 1);
  const c = loadVersion(i.outDir, 'atlas-thin');
  const of100 = [...c.fees, ...c.rates].filter((x) => x.institutionId === 100);
  assert.equal(of100.length, 4);
  // A carried row keeps the run it was published from.
  assert.ok(of100.every((x) => x.runId === 'atlas-fixture-1'));
});

test('should_not_carry_a_row_whose_document_is_now_over_90_days_old', () => {
  const i = input();
  assert.ok(publishRun(i).published);
  const later = new Date('2027-02-25T00:00:00Z');       // institution 100's document is now 97 days old
  const fresh = { ...DOCUMENTS['8'], fetchedAt: '2027-02-20T00:00:00Z' };
  const only200 = VERDICTS.filter((v) => v.record.institutionId === 200);
  const r = publishRun({ ...i, now: later, verdicts: only200, documents: { 8: fresh },
    run: run({ runId: 'atlas-later', startedAt: '2027-02-24T00:00:00Z' }) });
  assert.ok(r.published);
  if (!r.published) return;
  assert.equal(r.summary.counts.carriedForward, 0);
  assert.equal(r.summary.counts.expired, 6);   // all 6 old rows: none was within 90 days
});

test('should_refuse_a_version_that_removes_too_many_fees_of_a_covered_institution', () => {
  const i = input();
  assert.ok(publishRun(i).published);
  const next = VERDICTS.filter((v) => v !== named('NSF Fee', 100));   // 1 of institution 100's 4 rows
  const r = publishRun({ ...i, verdicts: next, run: run({ runId: 'atlas-fixture-2', startedAt: LATER }) });
  assert.equal(r.published, false);
  if (r.published) return;
  assert.match(r.why, /more than 10% of the fees, or every fee, of 1 institution\(s\) it covered: 100 \(1 of 4 removed, 3 left\)/);
  assert.equal(existsSync(join(i.outDir, 'atlas-fixture-2')), false);
  assert.equal(readLatest(i.outDir)!.version, 'atlas-fixture-1');
  const refused = JSON.parse(readFileSync(r.refusedFile!, 'utf8'));
  assert.deepEqual(refused.institutions[0].removed.map((e: { feeName: string }) => e.feeName), ['NSF Fee']);
  assert.equal(MAX_REMOVED_SHARE, 0.1);
});

test('should_refuse_when_a_covered_institution_would_lose_every_fee', () => {
  const i = input();
  assert.ok(publishRun(i).published);
  const next = VERDICTS.filter((v) => v.record.institutionId !== 200);  // its document is still read
  const r = publishRun({ ...i, verdicts: next, run: run({ runId: 'atlas-fixture-2', startedAt: LATER }) });
  assert.equal(r.published, false);
  if (!r.published) assert.match(r.why, /200 \(2 of 2 removed, 0 left\)/);
});

test('should_refuse_without_a_start_time_or_while_another_publish_holds_the_lock', () => {
  const i = input({ run: run({ startedAt: undefined }) });
  const r = publishRun(i);
  assert.equal(r.published, false);
  if (!r.published) assert.match(r.why, /does not say when it started/);
  const j = input();
  assert.ok(publishRun(j).published);
  writeFileSync(join(j.outDir, 'latest.json'), JSON.stringify({ ...readLatest(j.outDir), runStartedAt: null }));
  const k = publishRun({ ...j, run: run({ runId: 'atlas-fixture-2', startedAt: LATER }) });
  assert.equal(k.published, false);
  if (!k.published) assert.match(k.why, /latest version atlas-fixture-1 does not say when its run started/);
  // A lock held by a live process (the test runner's parent) refuses.
  const l = input();
  writeFileSync(join(l.outDir, LOCK), JSON.stringify({ pid: process.ppid, takenAt: '2026-11-30T00:00:00Z' }));
  const locked = publishRun(l);
  assert.equal(locked.published, false);
  if (!locked.published) assert.match(locked.why, new RegExp(`another publish \\(process ${process.ppid}, since 2026-11-30`));
  assert.equal(existsSync(join(l.outDir, 'atlas-fixture-1')), false);
});

test('should_take_over_a_lock_whose_process_is_gone_and_release_it_after', () => {
  const dead = spawnSync(process.execPath, ['-e', '']).pid!;      // finished, so no longer running
  const i = input();
  writeFileSync(join(i.outDir, LOCK), JSON.stringify({ pid: dead, takenAt: '2026-11-29T00:00:00Z' }));
  assert.ok(publishRun(i).published);
  assert.equal(existsSync(join(i.outDir, LOCK)), false);
  const lock = takeLock(i.outDir);
  assert.ok('release' in lock);
  if ('release' in lock) {
    const holder = JSON.parse(readFileSync(join(i.outDir, LOCK), 'utf8'));
    assert.equal(holder.pid, process.pid);
    assert.ok(!Number.isNaN(Date.parse(holder.takenAt)));
    lock.release();
  }
});

test('should_treat_an_unreadable_lock_as_held_until_it_is_60_seconds_old', () => {
  const i = input();
  const path = join(i.outDir, LOCK);
  writeFileSync(path, '');                                        // an empty lock, just made
  const r = publishRun(i);
  assert.equal(r.published, false);
  if (!r.published) assert.match(r.why, /cannot be read; it is treated as held until it is 60 s old/);
  const old = new Date(Date.now() - UNREADABLE_STALE_MS - 1000);
  utimesSync(path, old, old);                                     // the same empty lock, now stale
  assert.ok(publishRun(i).published);
  assert.equal(existsSync(path), false);
  assert.deepEqual(readdirSync(i.outDir).filter((f) => f.startsWith(LOCK)), []);   // no temp files left
});

test('should_let_only_one_of_two_takers_replace_the_same_stale_lock', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hamilton-lock-'));
  const main = join(dir, LOCK), brk = join(dir, BREAK_LOCK);
  const dead = spawnSync(process.execPath, ['-e', '']).pid!;
  const other = process.ppid;                                     // a live process: the other taker
  const holder = (pid: number) => JSON.stringify({ pid, takenAt: new Date().toISOString() });
  writeFileSync(main, holder(dead));                              // a stale lock both takers find
  // Step 1: the other taker found it stale first and holds the break lock.
  writeFileSync(brk, holder(other));
  // Step 2: this taker finds the same stale lock, but cannot take the break lock: it stops.
  const mine = takeLock(dir);
  assert.ok('heldBy' in mine);
  if ('heldBy' in mine) assert.match(mine.heldBy, /another publish is clearing a stale lock/);
  assert.equal(JSON.parse(readFileSync(main, 'utf8')).pid, dead, 'this taker did not touch the main lock');
  // Step 3: the other taker re-makes the main lock and lets go of the break lock.
  writeFileSync(main, holder(other));
  rmSync(brk);
  // Step 4: this taker tries again and finds the lock held by the other: only one holds it.
  const again = takeLock(dir);
  assert.ok('heldBy' in again);
  if ('heldBy' in again) assert.match(again.heldBy, new RegExp(`another publish \\(process ${other},`));
  assert.equal(JSON.parse(readFileSync(main, 'utf8')).pid, other);
  assert.equal(existsSync(brk), false);
});

test('should_take_over_a_break_lock_left_by_a_crash_and_then_the_stale_lock', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hamilton-lock-'));
  const dead = spawnSync(process.execPath, ['-e', '']).pid!;
  const holder = JSON.stringify({ pid: dead, takenAt: '2026-11-29T00:00:00Z' });
  writeFileSync(join(dir, LOCK), holder);
  writeFileSync(join(dir, BREAK_LOCK), holder);                   // a takeover that crashed midway
  const lock = takeLock(dir);
  assert.ok('release' in lock);
  assert.equal(JSON.parse(readFileSync(join(dir, LOCK), 'utf8')).pid, process.pid);
  assert.equal(existsSync(join(dir, BREAK_LOCK)), false);
  if ('release' in lock) lock.release();
  assert.deepEqual(readdirSync(dir), []);
});

test('should_publish_a_refused_version_once_james_approves_exactly_those_removals', () => {
  const i = input();
  assert.ok(publishRun(i).published);
  const next = VERDICTS.filter((v) => v !== named('NSF Fee', 100));
  const second = { ...i, verdicts: next, run: run({ runId: 'atlas-fixture-2', startedAt: LATER }) };
  const refused = publishRun(second);
  assert.equal(refused.published, false);
  if (refused.published) return;
  const seen = JSON.parse(readFileSync(refused.refusedFile!, 'utf8')).institutions[0];
  assert.equal(seen.institutionId, 100);
  assert.equal(seen.removalsHash, removalsHash(seen.removed));
  const write = (approvals: unknown[]) => writeFileSync(join(i.outDir, APPROVALS), JSON.stringify({ approvals }));
  const entry = (runId: string, hash: string) => ({
    runId, approvedBy: 'James', approvedAt: '2026-12-01', institutions: [{ institutionId: 100, removalsHash: hash }],
  });
  // A malformed entry approves nothing, and the refusal says so.
  write([{ runId: 'atlas-fixture-2', institutionIds: [100] }]);
  const bad = publishRun(second);
  assert.equal(bad.published, false);
  if (!bad.published) assert.match(bad.why, /approval 1 in .* needs a runId, institutions/);
  // An approval for another run approves nothing for this one.
  write([entry('atlas-other', seen.removalsHash)]);
  assert.equal(publishRun(second).published, false);
  // An approval for other removals than these does not apply.
  write([entry('atlas-fixture-2', removalsHash([]))]);
  const other = publishRun(second);
  assert.equal(other.published, false);
  if (!other.published) assert.match(other.why, /the approval for institution 100 was for other removals than these/);
  // The approval of exactly what James saw publishes; a malformed entry beside it is reported.
  write([entry('atlas-fixture-2', seen.removalsHash), { runId: 'broken' }]);
  const r = publishRun(second);
  assert.ok(r.published);
  if (!r.published) return;
  assert.deepEqual(r.diff.removed.map((e) => [e.institutionId, e.feeName]), [[100, 'NSF Fee']]);
  assert.deepEqual(r.summary.approvedRemovals, [{
    runId: 'atlas-fixture-2', approvedBy: 'James', approvedAt: '2026-12-01',
    institutionId: 100, removed: 1, before: 4, removalsHash: seen.removalsHash,
  }]);
  assert.equal(r.summary.approvalProblems.length, 1);
  assert.match(r.summary.approvalProblems[0], /approval 2 in .* needs a runId/);
  const written = JSON.parse(readFileSync(join(r.dir, 'summary.json'), 'utf8'));
  assert.equal(written.approvalProblems.length, 1);
  assert.deepEqual(approvalsFor(i.outDir, 'atlas-fixture-2').approved.length, 1);
});

test('should_count_rows_over_90_days_old_as_expired_not_removed', () => {
  const i = input();
  assert.ok(publishRun(i).published);
  // Institution 200's document (fetched 2026-11-01) is now 92 days old; the run reads it again
  // but its fees are all held, so without the expiry rule it would lose every fee and refuse.
  const later = new Date('2027-02-01T00:00:00Z');
  const docs = { ...DOCUMENTS, 7: { ...DOCUMENTS['7'], fetchedAt: '2027-01-30T00:00:00Z' } };
  const r = publishRun({ ...i, now: later, documents: docs, run: run({ runId: 'atlas-later', startedAt: '2027-01-31T00:00:00Z' }) });
  assert.ok(r.published, r.published ? '' : r.why);
  if (!r.published) return;
  assert.deepEqual(r.diff.removed, []);
  assert.deepEqual(r.diff.expired.map((e) => [e.institutionId, e.feeName]),
    [[200, 'Monthly Maintenance Fee'], [200, 'Overdraft Fee']]);
  assert.equal(r.summary.counts.expired, 2);
  assert.equal(r.summary.diff.expired, 2);
});

test('should_not_count_two_same_priced_rows_of_one_fee_as_a_change', () => {
  const s = sortVerdicts(VERDICTS, DOCUMENTS, NOW);
  const twice = { fees: [...s.fees, s.fees[0]], rates: s.rates };
  const d = diffCatalogs({ version: 'v1', ...twice }, twice);
  assert.deepEqual([d.added.length, d.removed.length, d.priceChanged.length, d.unchanged], [0, 0, 0, 7]);
});

test('should_pair_same_named_rows_by_numeric_price_order', () => {
  const s = sortVerdicts(VERDICTS, DOCUMENTS, NOW);
  const base = s.fees.find((f) => f.feeName === 'Overdraft Fee' && f.institutionId === 100)!;
  const at = (n: number) => ({ ...base, amountUsd: n });
  // $9 and $10 against $9 and $12: as text "$10" sorts before "$9" and would pair the wrong rows.
  const d = diffCatalogs({ version: 'v1', fees: [at(10), at(9)], rates: [] }, { fees: [at(9), at(12)], rates: [] });
  assert.deepEqual(d.priceChanged.map((e) => [e.before, e.after]), [['$10.00', '$12.00']]);
  assert.equal(d.unchanged, 1);
});

test('should_read_the_latest_catalog_by_institution_family_and_peer_median', () => {
  const i = input();
  assert.equal(loadLatest(i.outDir, NOW), null);
  assert.ok(publishRun(i).published);
  const c = loadLatest(i.outDir, NOW)!;
  assert.equal(c.version, 'atlas-fixture-1');
  assert.deepEqual(c.expired, []);
  assert.deepEqual(byInstitution(c, 100).fees.map((f) => f.feeName).sort(),
    ['Monthly Service Fee', 'NSF Fee', 'Overdraft Fee']);
  assert.equal(byInstitution(c, 100).rates.length, 1);
  assert.equal(byFamily(c, 'overdraft').fees.length, 2);
  assert.deepEqual(peerMedian(c, 'overdraft'), [{
    family: 'overdraft', unit: 'per_item', audience: 'consumer', median: 33.5, fees: 2, institutions: 2,
    mix: { consumer: 2 },
  }]);
  // A free fee counts as $0; a monthly fee is never pooled with a per-item fee.
  assert.deepEqual(peerMedian(c, 'monthly_maintenance').map((m) => [m.unit, m.median, m.fees]), [['per_month', 5, 2]]);
  assert.deepEqual(peerMedian(c, 'overdraft', { institutionIds: [200] }).map((m) => m.median), [35]);
  assert.deepEqual(peerRateMedian(c, 'overdraft').map((m) => m.median), [2]);
  assert.deepEqual(peerMedian(c, 'no_such_family'), []);
});

test('should_never_pool_consumer_and_business_fees_in_a_peer_median', () => {
  const s = sortVerdicts(VERDICTS, DOCUMENTS, NOW);
  const biz = s.fees.map((f) => (f.feeName === 'Overdraft Fee' && f.institutionId === 200 ? { ...f, audience: 'business' as const } : f));
  const c = { version: 'v', publishedAt: '', fees: biz, rates: s.rates, expired: [] };
  assert.deepEqual(peerMedian(c, 'overdraft').map((m) => [m.audience, m.median, m.fees]),
    [['business', 35, 1], ['consumer', 32, 1]]);
  assert.deepEqual(peerMedian(c, 'overdraft', { audience: 'consumer' }).map((m) => m.median), [32]);
});

test('should_leave_out_and_list_rows_older_than_90_days_when_reading', () => {
  const i = input();
  assert.ok(publishRun(i).published);
  const c = loadLatest(i.outDir, new Date('2027-02-01T00:00:00Z'))!;   // doc 8 is 92 days old, doc 7 is 73
  assert.deepEqual([...new Set(c.expired.map((e) => e.row.institutionId))], [200]);
  assert.ok(c.expired.every((e) => e.reason === 'fetched_over_90_days'));
  assert.equal(c.fees.some((f) => f.institutionId === 200), false);
  assert.equal(freshAt(loadVersion(i.outDir, 'atlas-fixture-1'), NOW).expired.length, 0);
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
  assert.match(ok.stdout, /published 6 dollar and 1 rate fees for 4 institutions; held 4/);
  assert.match(ok.stdout, /James's decision/);
  assert.equal(readLatest(join(dir, 'hamilton'))!.version, 'atlas-cli-complete');
  assert.deepEqual(runFiles({ stages: [] }).problems,
    ['the run record names no Darwin verdicts file', 'the run record names no document list file']);
});
