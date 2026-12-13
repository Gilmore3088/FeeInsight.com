import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completeDocumentRead, readDocument, toRecord, dedupe, MAX_TURNS } from './read.ts';
import { sourceLines, nextBatch, sourceHash } from './completeness.ts';
import { docView, squash } from '../deming-audit/text.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { check } from './tools.ts';
import { applyCheck } from '../fees/publish.ts';
import { createModelClient, InMemoryLedger } from '../model/wrapper.ts';
const text = 'Schedule of Fees\nNSF Fee $30.00\nStop Payment $25.00\nWire Transfer $20.00';
const source = storedTextSource(7, text, null), now = () => new Date('2026-12-12T00:00:00Z');
const raw = (name = 'NSF Fee', amount = 30, family = 'nsf') => ({ feeName: name, quote: `${name} $${amount}.00`, family, amountUsd: amount, priceKind: 'flat', unit: 'per_item', audience: 'consumer' });
function setup(responder: (r: any, n: number) => string | Promise<string>, s = source) {
  const calls: any[] = [], ledger = new InMemoryLedger();
  const client = createModelClient({ transport: async (r) => { calls.push(r); return { text: await responder(r, calls.length), usage: { inputTokens: 10, outputTokens: 10 } }; },
    prices: { m: { inputPerMillion: 0, outputPerMillion: 0 } }, capUsd: 1, pauseAtUsd: 1, ledger, now, sleep: async () => {} });
  return { calls, ledger, input: { client, model: 'm', runId: 'r', institutionId: 1, sourceDocumentId: 7, source: s, now } };
}
function saved(input: any, value = raw()) { const f = toRecord(value, input); const c = check(f.record, input.source); assert.ok(c.result.ok); return { fees: [applyCheck(c.record, c.result, now())], families: [f.family!] }; }
function lines(request: any) { const m = request.messages.findLast((m: any) => m.content.includes('<lines>')); return JSON.parse(/<lines>\n([^]*?)\n<\/lines>/.exec(m.content)![1]); }
const review = (line: any, decision = 'unresolved', feeIds: string[] = []) => ({ lineId: line.id, decision, quote: line.text, reason: 'Mock source review for this exact line', feeIds });

test('normal entry re-reads a row with a second price despite its first fee quoting the whole row', async () => {
  const s = storedTextSource(7, 'Wire Transfer incoming $15.00 outgoing $25.00', null);
  const first = { ...raw('Wire Transfer', 15, 'wire'), quote: s.pages[0].text };
  const second = { ...first, amountUsd: 25 };
  const x = setup((r, n) => n === 1 ? JSON.stringify({ action: 'submit', fees: [first] })
    : JSON.stringify({ action: 'add', fees: [second], reviews: lines(r).map((l: any) => review(l, 'added', ['add:0'])) }), s);
  const result = await readDocument(x.input);
  assert.deepEqual(result.fees.map((f) => f.amountUsd), [15, 25]); assert.equal(result.turns, 2);
  assert.deepEqual(result.completion!.remainingLineIds, []);
});
test('saved duplicate baseline cannot suppress a new fee; later failure retains every success', async () => {
  const x = setup((r, n) => {
    if (n > 1) throw Object.assign(new Error('provider unavailable'), { name: 'TransportError', status: 422 });
    return JSON.stringify({ action: 'add', fees: [raw('Stop Payment', 25, 'stop_payment')], reviews: [] });
  });
  const baseline = saved(x.input); baseline.fees.push({ ...baseline.fees[0] }); baseline.families.push('nsf');
  const r = await completeDocumentRead(x.input, baseline);
  assert.equal(r.fees.length, 3); assert.deepEqual(r.fees.slice(0, 2), baseline.fees);
  assert.equal(r.fees[2].amountUsd, 25); assert.equal(r.completion!.stopKind, 'error');
  assert.equal(r.completion!.shown.length, 1, 'a failed call is not a shown-line receipt');
});
test('same quote retains distinct pricing units, products, audiences and tier conditions', () => {
  const x = setup(() => ''); const base = saved(x.input).fees[0];
  const rows = [base, { ...base, unit: 'per_month' as const }, { ...base, product: 'Other Account' }, { ...base, audience: 'business' as const }, { ...base, conditions: 'Gold tier' }];
  assert.equal(dedupe(rows.map((record) => ({ family: 'nsf', record }))).length, 5);
});
test('unresolved front rows rotate behind unseen rows; no source line is clipped to fit', () => {
  const s = storedTextSource(7, Array.from({ length: 150 }, (_, i) => `Wire Transfer ${i} $20.00`).join('\n'), null);
  const all = sourceLines(s), first = nextBatch(all, new Set()), seen = new Set(first.map((l) => l.id));
  const second = nextBatch(all, new Set(), seen); assert.ok(second.every((l) => !seen.has(l.id)));
  const huge = sourceLines(storedTextSource(7, `Wire Transfer ${'words '.repeat(2000)}$25.00`, null));
  assert.equal(nextBatch(huge, new Set()).length, 0); assert.equal(huge.length, 1);
});
test('unmatched IDs, unrelated additions, empty reasons and unresolved reviews never settle a line', async () => {
  const x = setup((r) => JSON.stringify({ action: 'add', fees: [raw('Stop Payment', 25, 'stop_payment')], reviews: lines(r).map((l: any) => review(l, 'added', ['add:99'])) }));
  const r = await completeDocumentRead(x.input, saved(x.input), { maxTurns: 1 });
  assert.equal(r.fees.length, 2); assert.equal(r.completion!.decidedLineIds.length, 0); assert.equal(r.completion!.remainingLineIds.length, 3);
});
test('cap is shared with normal reads; replay refuses changed source checkpoints before calling', async () => {
  const x = setup(() => JSON.stringify({ action: 'add', fees: [], reviews: [] }));
  const r = await completeDocumentRead(x.input, saved(x.input), { maxTurns: 200 }); assert.equal(r.turns, MAX_TURNS);
  const prior = x.calls.length;
  await assert.rejects(completeDocumentRead(x.input, saved(x.input), { checkedLineIds: ['p1:l2'], sourceHash: 'changed' }), /checkpoint/);
  assert.equal(x.calls.length, prior);
});
test('audit uses actual source contexts, never final quote reconstruction or the known-fee list', async () => {
  const x = setup((r) => JSON.stringify({ action: 'add', fees: [], reviews: lines(r).map((l: any) => review(l)) }));
  const r = await completeDocumentRead(x.input, saved(x.input), { maxTurns: 1 });
  const report = { textId: 7, completion: r.completion, secondLook: r.secondLook };
  const before = docView(7, 1, source, report, []), after = docView(7, 1, source, report, [text]);
  assert.equal(before.secondLookEvidence, 'observed'); assert.deepEqual(after.secondLook, before.secondLook);
  assert.ok(before.secondLook!.sq.includes(squash('Stop Payment $25.00')));
  assert.ok(!before.secondLook!.sq.includes('kept:0'));
  const legacy = docView(7, 1, source, { textId: 7, secondLook: { lines: 1, added: 0 } }, []);
  assert.equal(legacy.secondLookEvidence, 'reconstructed');
  assert.equal(r.completion!.sourceHash, sourceHash(source));
});
