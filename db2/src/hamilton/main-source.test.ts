import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Verdict } from '../darwin/check.ts';
import { chooseMainSources, MAIN_SOURCE_VERSION, type SourceInfo } from './main-source.ts';

let n = 0;
const v = (
  institutionId: number, sourceDocumentId: number, family: string, verdict: 'kept' | 'rejected' = 'kept',
): Verdict => ({
  family, verdict, reason: verdict === 'kept' ? 'confirmed' : 'wrong_price', note: '', correction: null,
  record: { institutionId, sourceDocumentId, feeName: `fee ${++n}`, quote: `fee ${n} $5` } as Verdict['record'],
});
const docIds = (vs: Verdict[]) => vs.map((x) => x.record.sourceDocumentId);

test('should_publish_only_the_document_with_the_most_kept_fees_and_set_the_rest_aside', () => {
  const verdicts = [v(1, 10, 'overdraft'), v(1, 10, 'nsf'), v(1, 20, 'overdraft'), v(2, 30, 'atm')];
  const r = chooseMainSources(verdicts, {});
  assert.deepEqual(docIds(r.published), [10, 10, 30]);
  assert.deepEqual(docIds(r.setAside.map((s) => s.verdict)), [20]);
  assert.equal(r.setAside[0].reason, 'not_main_source');
  assert.equal(r.setAside[0].mainSourceDocumentId, 10);
  const one = r.main.find((m) => m.institutionId === 1)!;
  assert.equal(one.sourceDocumentId, 10);
  assert.equal(one.kept, 2);
  assert.equal(one.candidates, 2);
  assert.match(one.why, /most fees kept/);
  assert.match(MAIN_SOURCE_VERSION, /^main-source-\d+$/);
});

test('should_break_a_tie_on_kept_fees_by_more_fee_families', () => {
  const verdicts = [v(1, 10, 'overdraft'), v(1, 10, 'overdraft'), v(1, 20, 'overdraft'), v(1, 20, 'nsf')];
  const r = chooseMainSources(verdicts, {});
  assert.equal(r.main[0].sourceDocumentId, 20);
  assert.match(r.main[0].why, /more fee families/);
});

test('should_break_a_full_tie_by_magellans_primary_label_then_the_lower_id', () => {
  const verdicts = [v(1, 10, 'overdraft'), v(1, 20, 'overdraft'), v(2, 40, 'atm'), v(2, 30, 'atm')];
  const docs: Record<string, SourceInfo> = { 20: { role: 'primary' } };
  const r = chooseMainSources(verdicts, docs);
  assert.equal(r.main.find((m) => m.institutionId === 1)!.sourceDocumentId, 20);
  assert.match(r.main.find((m) => m.institutionId === 1)!.why, /Magellan's primary/);
  assert.equal(r.main.find((m) => m.institutionId === 2)!.sourceDocumentId, 30);
});

test('should_treat_a_fee_web_page_or_a_supplied_file_like_any_other_source', () => {
  // A bank with no PDF schedule: its fee web page is the main source when it has the most fees.
  const verdicts = [v(1, 10, 'overdraft'), v(1, 20, 'overdraft'), v(1, 20, 'nsf')];
  const docs: Record<string, SourceInfo> = { 10: { role: 'primary', format: 'text_pdf' }, 20: { format: 'html' } };
  const r = chooseMainSources(verdicts, docs);
  assert.equal(r.main[0].sourceDocumentId, 20);
});

test('should_never_choose_by_rejected_fees_and_keep_rejected_verdicts_out_of_the_set_aside_list', () => {
  const verdicts = [v(1, 10, 'overdraft'), v(1, 20, 'overdraft', 'rejected'), v(1, 20, 'nsf', 'rejected')];
  const r = chooseMainSources(verdicts, {});
  assert.equal(r.main[0].sourceDocumentId, 10);
  assert.equal(r.setAside.length, 0);
  // A rejected verdict stays on the list Hamilton counts; it is never published either way.
  assert.equal(r.published.length, 3);
});

test('should_leave_case_texts_untouched_and_choose_nothing_for_an_institution_with_no_kept_fee', () => {
  const verdicts = [v(900000001, 900000001, 'atm'), v(900000001, 900000002, 'atm'), v(3, 50, 'nsf', 'rejected')];
  const r = chooseMainSources(verdicts, { 900000001: { origin: 'casebook' }, 900000002: { origin: 'casebook' } });
  assert.equal(r.published.length, 3);
  assert.equal(r.setAside.length, 0);
  assert.deepEqual(r.main, []);
});

test('should_give_the_same_choice_whatever_order_the_verdicts_come_in', () => {
  const verdicts = [v(1, 30, 'atm'), v(1, 10, 'nsf'), v(1, 20, 'overdraft')];
  const a = chooseMainSources(verdicts, {}).main[0].sourceDocumentId;
  const b = chooseMainSources([...verdicts].reverse(), {}).main[0].sourceDocumentId;
  assert.equal(a, 10);
  assert.equal(b, 10);
});
