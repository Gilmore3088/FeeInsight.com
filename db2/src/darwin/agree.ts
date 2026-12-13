// The three-model agreement step: an experiment to replace Darwin's single checker with a vote.
// Two versions are tried on the practice key and the loser is deleted before any merge:
//   checkers: Claude (Knox) reads; two other models check each fee blind, in Darwin's role.
//   readers:  three models read the same text; plain code pairs their lists; singles are re-checked.
// In both, a fee is published when the quote check passes and 2 of the 3 models stand behind it.
// Pairing is Deming's frozen rule (pairUp in src/deming/score.ts) at the same price. Plain code.

import { pairUp, samePrice } from '../deming/score.ts';
import { familyFeeLines } from '../fees/record.ts';
import type { FeeToCheck, Verdict } from './check.ts';

const by = (f: FeeToCheck) => f.record.institutionId;

function groups<T>(items: T[], key: (t: T) => number): Map<number, T[]> {
  const out = new Map<number, T[]>();
  for (const t of items) out.set(key(t), [...(out.get(key(t)) ?? []), t]);
  return out;
}

/** Pairs of one institution's fees from two readers that are the same fee at the same price. */
export function agreeingPairs(a: FeeToCheck[], b: FeeToCheck[]): { a: number; b: number }[] {
  const la = familyFeeLines(a), lb = familyFeeLines(b);
  return pairUp(la, lb).filter(({ k, r }) => samePrice(la[k], lb[r])).map(({ k, r }) => ({ a: k, b: r }));
}

export interface Agreed { fee: FeeToCheck; by: number[] }
export interface Single { reader: number; fee: FeeToCheck }

/** Three readers' fees (reader 0 is Claude). A fee two or three readers found at the same price is
 * agreed, keeping the first reader's copy; a fee only one reader found is a single, to re-check. */
export function threeReaders(readers: [FeeToCheck[], FeeToCheck[], FeeToCheck[]]): { agreed: Agreed[]; singles: Single[] } {
  const agreed: Agreed[] = [], singles: Single[] = [];
  const per = readers.map((r) => groups(r, by));
  const ids = new Set(readers.flatMap((r) => r.map(by)));
  for (const id of [...ids].sort((x, y) => x - y)) {
    const [r0, r1, r2] = per.map((g) => g.get(id) ?? []);
    const p1 = new Map(agreeingPairs(r0, r1).map((p) => [p.a, p.b]));
    const p2 = new Map(agreeingPairs(r0, r2).map((p) => [p.a, p.b]));
    r0.forEach((fee, i) => {
      const who = [0, ...(p1.has(i) ? [1] : []), ...(p2.has(i) ? [2] : [])];
      if (who.length >= 2) agreed.push({ fee, by: who }); else singles.push({ reader: 0, fee });
    });
    const used1 = new Set(p1.values()), used2 = new Set(p2.values());
    const rest1 = r1.filter((_, i) => !used1.has(i)), rest2 = r2.filter((_, i) => !used2.has(i));
    const p12 = agreeingPairs(rest1, rest2);
    for (const p of p12) agreed.push({ fee: rest1[p.a], by: [1, 2] });
    const done1 = new Set(p12.map((p) => p.a)), done2 = new Set(p12.map((p) => p.b));
    rest1.forEach((fee, i) => { if (!done1.has(i)) singles.push({ reader: 1, fee }); });
    rest2.forEach((fee, i) => { if (!done2.has(i)) singles.push({ reader: 2, fee }); });
  }
  return { agreed, singles };
}

/** One fee's two blind checks, same order as the fees. The reader that found the fee is one vote,
 * so one checker keeping it makes 2 of 3. Neither keeping it is a disagreement, never published. */
export function twoOfThree(x: Verdict[], y: Verdict[], names: [string, string]): Verdict[] {
  if (x.length !== y.length) throw new Error(`the two checks differ in length: ${x.length} and ${y.length}`);
  return x.map((vx, i) => {
    const vy = y[i];
    if (vx.verdict === 'kept') return { ...vx, note: `kept by ${names[0]}${vy.verdict === 'kept' ? ` and ${names[1]}` : ''}: ${vx.note}` };
    if (vy.verdict === 'kept') return { ...vy, note: `kept by ${names[1]}: ${vy.note}` };
    return { ...vx, note: `${names[0]}: ${vx.reason}, ${vx.note}; ${names[1]}: ${vy.reason}, ${vy.note}` };
  });
}

/** An agreed fee as a kept verdict, so the twin rules and the scorer read it like Darwin's. */
export function agreedVerdict(a: Agreed, names: string[]): Verdict {
  return { ...a.fee, verdict: 'kept', reason: 'confirmed', note: `read alike by ${a.by.map((i) => names[i]).join(', ')}`, correction: null };
}
