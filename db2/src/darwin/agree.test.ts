import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agreeingPairs, agreedVerdict, threeReaders, twoOfThree } from './agree.ts';
import type { FeeToCheck, Verdict } from './check.ts';
import type { FeeRecord } from '../fees/record.ts';

function fee(institutionId: number, feeName: string, amountUsd: number, quote: string, family = 'nsf'): FeeToCheck {
  const record = {
    institutionId, sourceDocumentId: institutionId * 10, page: 1, feeName, quote, priceKind: 'flat', amountUsd,
    amountMaxUsd: null, ratePct: null, unit: 'per_item', product: null, audience: 'consumer', status: 'checked',
  } as unknown as FeeRecord;
  return { family, record };
}
const v = (f: FeeToCheck, kept: boolean): Verdict =>
  ({ ...f, verdict: kept ? 'kept' : 'rejected', reason: kept ? 'confirmed' : 'not_in_document', note: 'n', correction: null } as Verdict);

test('same fee at the same price pairs; another price does not', () => {
  const a = [fee(1, 'NSF fee', 35, 'NSF fee $35')];
  assert.deepEqual(agreeingPairs(a, [fee(1, 'NSF fee', 35, 'NSF fee $35')]), [{ a: 0, b: 0 }]);
  assert.deepEqual(agreeingPairs(a, [fee(1, 'NSF fee', 30, 'NSF fee $30')]), []);
});

test('two of three readers agree; a fee only one reader found is a single', () => {
  const nsf = (i: number) => fee(i, 'NSF fee', 35, 'NSF fee $35');
  const stop = (i: number) => fee(i, 'Stop payment fee', 30, 'Stop payment $30', 'stop_payment');
  const wire = (i: number) => fee(i, 'Wire transfer fee', 25, 'Outgoing wire $25', 'wire');
  const { agreed, singles } = threeReaders([[nsf(1), wire(1)], [nsf(1), stop(1)], [stop(1)]]);
  assert.deepEqual(agreed.map((a) => [a.fee.record.feeName, a.by]), [['NSF fee', [0, 1]], ['Stop payment fee', [1, 2]]]);
  assert.deepEqual(singles.map((s) => [s.reader, s.fee.record.feeName]), [[0, 'Wire transfer fee']]);
});

test('institutions never pair across each other', () => {
  const { agreed, singles } = threeReaders([[fee(1, 'NSF fee', 35, 'NSF fee $35')], [fee(2, 'NSF fee', 35, 'NSF fee $35')], []]);
  assert.equal(agreed.length, 0);
  assert.equal(singles.length, 2);
});

test('one checker keeping a fee makes 2 of 3; neither keeping it is a disagreement', () => {
  const fees = [fee(1, 'a', 1, 'a $1'), fee(1, 'b', 2, 'b $2'), fee(1, 'c', 3, 'c $3')];
  const out = twoOfThree([v(fees[0], true), v(fees[1], false), v(fees[2], false)],
    [v(fees[0], true), v(fees[1], true), v(fees[2], false)], ['gpt', 'gemini']);
  assert.deepEqual(out.map((x) => x.verdict), ['kept', 'kept', 'rejected']);
  assert.match(out[0].note, /kept by gpt and gemini/);
  assert.match(out[1].note, /kept by gemini/);
  assert.match(out[2].note, /gpt: not_in_document.*gemini: not_in_document/);
  assert.throws(() => twoOfThree([v(fees[0], true)], [], ['x', 'y']));
});

test('an agreed fee becomes a kept verdict naming who agreed', () => {
  const out = agreedVerdict({ fee: fee(1, 'NSF fee', 35, 'NSF fee $35'), by: [0, 2] }, ['claude', 'gpt', 'gemini']);
  assert.equal(out.verdict, 'kept');
  assert.equal(out.note, 'read alike by claude, gemini');
});
