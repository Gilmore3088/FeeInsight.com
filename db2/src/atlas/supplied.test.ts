// Person-supplied files: the folder and manifest are checked in plain code, and Hamilton gives
// them no special trust. No network, no model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Verdict } from '../darwin/check.ts';
import { decide, type DocumentInfo } from '../hamilton/rule.ts';
import { sha256 } from '../magellan/store.ts';
import { fileIdOf } from './fetch.ts';
import { entryProblem, loadSuppliedFiles, withSupplied } from './supplied.ts';

const NOW = new Date('2026-12-01T12:00:00Z');
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Font >> endobj\n(Overdraft fee $30)\n%%EOF');
const LIST = [{ id: 80, name: 'Bank 80', homeUrl: 'https://www.bank.test/' }, { id: 81, name: 'Bank 81', homeUrl: 'https://b81.test/' }];
const entry = (o: object = {}) => ({ institutionId: 80, file: 'fees.pdf', sourceUrl: 'https://bank.test/fees.pdf',
  obtainedAt: '2026-11-30', ...o });
const load = (dir: string) => loadSuppliedFiles(dir, NOW, LIST);
const details = (s: { failures: { detail: string }[] }) => s.failures.map((f) => f.detail);

function folder(manifest: unknown, files: Record<string, string | Buffer> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'supplied-'));
  for (const [path, body] of Object.entries(files)) {
    if (path.includes('/')) mkdirSync(join(dir, path.split('/')[0]), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  if (manifest !== undefined) writeFileSync(join(dir, 'manifest.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
  return dir;
}

test('should_read_a_listed_file_with_its_id_format_source_and_date', () => {
  const dir = folder([entry()], { '80/fees.pdf': PDF, '80/.DS_Store': 'x' });
  const s = load(dir);
  assert.deepEqual(s.failures, []);
  assert.deepEqual(s.mismatches, []);
  assert.deepEqual(s.files, [{
    sourceDocumentId: fileIdOf(80, sha256(PDF)), institutionId: 80, filePath: join(dir, '80', 'fees.pdf'),
    format: 'text_pdf', fetchedAt: '2026-11-30T00:00:00.000Z', url: 'https://bank.test/fees.pdf',
    origin: 'person_supplied', sourceUrl: 'https://bank.test/fees.pdf',
  }]);
});

test('should_label_a_supplied_page_as_a_web_page', () => {
  const dir = folder([entry({ file: 'fees.html' })], { '80/fees.html': '<html><p>NSF fee $30. ' + 'Words. '.repeat(100) + '</p></html>' });
  assert.equal(load(dir).files[0].format, 'web_page');
});

test('should_label_a_supplied_schedule_primary_a_page_supporting_and_leave_an_unlabelled_file_unlabelled', () => {
  const page = '<html><p>Checking: $5 monthly. ' + 'Words. '.repeat(100) + '</p></html>';
  const dir = folder([entry({ contentKind: 'business_fee_schedule' }), entry({ file: 'checking.html', contentKind: 'product_page' }),
    entry({ institutionId: 81, sourceUrl: 'https://b81.test/fees.pdf' })], { '80/fees.pdf': PDF, '80/checking.html': page, '81/fees.pdf': PDF });
  const s = load(dir);
  assert.deepEqual(s.failures, []);
  assert.deepEqual(s.files.map((f) => f.role), ['primary', 'supporting', undefined]);
});

test('should_keep_a_supplied_out_of_scope_file_out_of_scope', () => {
  const s = load(folder([entry({ contentKind: 'out_of_scope' })], { '80/fees.pdf': PDF }));
  assert.equal(s.files[0].role, 'out_of_scope');
});

test('should_refuse_a_content_kind_not_on_magellans_list', () => {
  const s = load(folder([entry({ contentKind: 'fee_list' })], { '80/fees.pdf': PDF }));
  assert.match(details(s)[0], /contentKind fee_list is not one of consumer_fee_schedule/);
});

test('should_refuse_entries_without_a_source_address_or_a_strict_iso_date', () => {
  assert.match(entryProblem(entry({ sourceUrl: '' }), NOW)!, /sourceUrl/);
  assert.match(entryProblem(entry({ sourceUrl: 'ftp://x/y' }), NOW)!, /sourceUrl/);
  for (const d of ['last week', '1', '2026', '12/01/2026', 'Dec 1 2026', '2026-11-30 10:00']) {
    assert.match(entryProblem(entry({ obtainedAt: d }), NOW)!, /obtainedAt/, d);
  }
  for (const d of ['2026-02-30', '2026-13-01', '2026-00-10', '2026-04-31', '2025-02-29']) {
    assert.match(entryProblem(entry({ obtainedAt: d }), NOW)!, /obtainedAt/, `impossible day ${d}`);
  }
  assert.equal(entryProblem(entry({ obtainedAt: '2024-02-29' }), NOW), null, 'a real leap day');
  assert.equal(entryProblem(entry({ obtainedAt: '2026-11-30T10:15:00Z' }), NOW), null);
  assert.match(entryProblem(entry({ obtainedAt: '2027-01-01' }), NOW)!, /future/);
  assert.match(entryProblem(entry({ file: '../80/fees.pdf' }), NOW)!, /plain file name/);
  assert.match(entryProblem(entry({ institutionId: '80' }), NOW)!, /institutionId/);
  assert.equal(entryProblem(entry(), NOW), null);
});

test('should_fail_a_missing_manifest_a_missing_file_an_unlisted_file_and_a_repeat', () => {
  assert.match(load(folder(undefined)).failures[0].detail, /manifest\.json: no file/);
  assert.match(load(folder('{oops')).failures[0].detail, /not JSON/);
  const s = load(folder([entry(), entry({ file: 'gone.pdf' }), entry({ file: 'copy.pdf' })],
    { '80/fees.pdf': PDF, '80/copy.pdf': PDF, '81/stray.pdf': PDF }));
  assert.equal(s.files.length, 1);
  assert.deepEqual(details(s).map((d) => d.replace(/ at .*| .*is not a file/, '')), [
    'not read: no file',
    'not read: the same file is listed twice for this institution',
    'not read: not in manifest.json, so its source and date are unknown',
  ]);
});

test('should_compare_manifest_names_exactly_and_not_also_call_the_file_unlisted', () => {
  const s = load(folder([entry({ file: 'Fees.pdf' })], { '80/fees.pdf': PDF }));
  assert.equal(s.files.length, 0);
  assert.deepEqual(details(s), ['not read: the manifest says Fees.pdf but the file is named fees.pdf; names must match exactly']);
  const ok = load(folder([entry({ file: 'Fees.pdf' })], { '80/Fees.pdf': PDF }));
  assert.deepEqual(ok.failures, []);
  assert.equal(ok.files.length, 1);
});

test('should_explain_a_name_that_differs_only_in_unicode_form', () => {
  const nfd = 'Tarifa-Café.pdf', nfc = 'Tarifa-Café.pdf';
  const s = load(folder([entry({ file: nfc })], { [`80/${nfd}`]: PDF }));
  assert.equal(s.files.length, 0);
  assert.equal(s.failures.length, 1, 'one failure, not also "unlisted"');
  assert.match(details(s)[0], /two different Unicode forms \(NFC and NFD\)/);
});

test('should_fail_an_institution_that_is_not_on_the_list', () => {
  const s = load(folder([entry({ institutionId: 99 })], { '99/fees.pdf': PDF }));
  assert.equal(s.files.length, 0);
  assert.match(details(s)[0], /institution 99 is not in the institution list/);
});

test('should_read_but_record_a_source_address_off_the_institutions_site', () => {
  const s = load(folder([entry({ sourceUrl: 'https://docs-cdn.test/bank/fees.pdf' }),
    entry({ institutionId: 81, sourceUrl: 'https://online.b81.test/fees.pdf' })], { '80/fees.pdf': PDF, '81/fees.pdf': PDF }));
  assert.equal(s.files.length, 2);
  assert.equal(s.mismatches.length, 1, 'a subdomain of the home site is on the site');
  assert.match(s.mismatches[0].detail, /docs-cdn\.test is not on the institution's site \(bank\.test\)/);
});

test('should_refuse_links_and_anything_that_resolves_outside_the_folder', () => {
  const outside = mkdtempSync(join(tmpdir(), 'outside-'));
  writeFileSync(join(outside, 'secret.pdf'), PDF);
  mkdirSync(join(outside, '80'));
  writeFileSync(join(outside, '80', 'fees.pdf'), PDF);
  // A linked file inside a real institution folder.
  const a = folder([entry({ file: 'link.pdf' })], { '80/real.pdf': PDF });
  symlinkSync(join(outside, 'secret.pdf'), join(a, '80', 'link.pdf'));
  assert.equal(load(a).files.length, 0);
  assert.match(details(load(a))[0], /link\.pdf is a link/);
  // A linked institution folder.
  const b = folder([entry()]);
  symlinkSync(join(outside, '80'), join(b, '80'));
  const sb = load(b);
  assert.equal(sb.files.length, 0);
  assert.match(details(sb)[0], /80 is a link/);
  assert.ok(details(sb).some((d) => /only manifest\.json and institution folders/.test(d)), 'the linked folder is named in the layout check');
  // A linked manifest.
  const c = mkdtempSync(join(tmpdir(), 'supplied-'));
  writeFileSync(join(outside, 'manifest.json'), '[]');
  symlinkSync(join(outside, 'manifest.json'), join(c, 'manifest.json'));
  assert.match(details(load(c))[0], /manifest\.json: .* is a link/);
});

test('should_name_every_unexpected_top_level_entry_and_skip_dot_entries', () => {
  const dir = folder([entry()], { '80/fees.pdf': PDF, 'notes.txt': 'x', 'misc/a.pdf': PDF, '.git/config': 'x', '.DS_Store': 'x' });
  const s = load(dir);
  assert.equal(s.files.length, 1);
  assert.deepEqual(s.failures.map((f) => f.item).sort(), ['supplied entry misc', 'supplied entry notes.txt']);
});

test('should_read_a_supplied_file_once_when_magellan_already_stored_the_same_bytes', () => {
  const s = load(folder([entry()], { '80/fees.pdf': PDF }));
  const fetched = [{ ...s.files[0], origin: undefined, filePath: 'magellan/files/x.pdf' }];
  const w = withSupplied(fetched, s);
  assert.deepEqual(w.files, []);
  assert.deepEqual(w.counts, { personSupplied: 0, suppliedAlreadyFetched: 1, suppliedNotRead: 0, suppliedSourceOffSite: 0 });
  assert.deepEqual(withSupplied(fetched, undefined).counts, {});
});

test('should_give_a_person_supplied_document_no_special_trust_in_hamilton', () => {
  // A fee Hamilton's own fixture publishes: Darwin kept it and it passes today's quote check.
  const fixtures = join(import.meta.dirname, '..', 'hamilton', 'fixtures');
  const verdicts = JSON.parse(readFileSync(join(fixtures, 'verdicts.json'), 'utf8')) as Verdict[];
  const v = verdicts.find((x) => x.record.feeName === 'NSF Fee' && x.record.institutionId === 100)!;
  const doc = (origin: DocumentInfo['origin'], fetchedAt: string): DocumentInfo =>
    ({ institutionId: v.record.institutionId, fetchedAt, origin });
  const fresh = '2026-11-30T00:00:00.000Z', old = '2026-06-01T00:00:00.000Z';
  const asFetched = decide(v, doc('stored_file', fresh), NOW);
  const asSupplied = decide(v, doc('person_supplied', fresh), NOW);
  assert.equal(asFetched.kind, 'fee');
  assert.deepEqual(asSupplied, asFetched, 'the same decision as a fetched file');
  assert.equal(decide(v, doc('person_supplied', old), NOW).kind, 'held');
  assert.equal(decide(v, doc('person_supplied', old), NOW).kind, decide(v, doc('stored_file', old), NOW).kind,
    'the 90-day rule holds the same way');
  const rejected = { ...v, verdict: 'rejected', reason: 'wrong_price' } as unknown as Verdict;
  assert.equal(decide(rejected, doc('person_supplied', fresh), NOW).kind, 'rejected', 'Darwin still decides');
});
