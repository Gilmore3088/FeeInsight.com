// One command that prints the score: precision, recall and coverage against an answer key.
//   node src/deming/score-cli.ts --key <key.json> --fees <fees.json> [--by-institution] [--list-unscored]
// The fees file is a JSON list of fee lines (src/deming/score.ts, FeeLine), or Knox's records or
// Darwin's verdicts ({ family, record }). Plain code, no model.

import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { judgeInstitution, score, type FeeLine, type Score } from './score.ts';
import { keyFeeLines, loadKey, validateKey, type KeyFile } from './key-file.ts';
import { familyFeeLines } from '../fees/record.ts';

export const GATE = { precision: 0.97, recall: 0.85 };

const pct = (x: number | null) => (x == null ? '  n/a' : `${(100 * x).toFixed(1)}%`);
const range = (r: [number, number] | null) => (r ? `${(100 * r[0]).toFixed(1)} to ${(100 * r[1]).toFixed(1)}` : 'n/a');

export interface Coverage { covered: number; institutions: number; share: number | null }

/** Coverage: the share of the key's institutions for which the reader produced any fee. */
export function coverage(k: KeyFile, fees: FeeLine[]): Coverage {
  const have = new Set(fees.map((f) => f.institutionId));
  const covered = k.institutions.filter((i) => have.has(i.institutionId)).length;
  return { covered, institutions: k.institutions.length, share: k.institutions.length ? covered / k.institutions.length : null };
}

type FamilyRecord = Parameters<typeof familyFeeLines>[0][number];

/** The fees to score from a fees file: a list of fee lines, or a list of { family, record } as
 * Knox's records and Darwin's verdicts are written (only kept fees count), so the family is known. */
export function readerFees(rows: (FeeLine | FamilyRecord)[]): FeeLine[] {
  return rows.flatMap((x) => ('record' in x ? familyFeeLines([x]) : [x]));
}

/** A warning when no fee carries a family: then the family rule and the fee-name test cannot
 * apply, and the score is the likeness rule alone. */
export function familyWarning(fees: FeeLine[]): string | null {
  return fees.length && !fees.some((f) => f.family)
    ? 'Warning: no fee in this file carries a family, so the family rule and the fee-name test do not apply '
      + '(docs/scoring.md). Score the Knox records or Darwin verdicts file instead.'
    : null;
}

/** Every reader fee judged against a key line with no scorable price, with that key line, so a
 * person can check each one (docs/scoring.md, "Same printed line"). */
export function unscoredList(k: KeyFile, fees: FeeLine[]): string[] {
  const key = keyFeeLines(k);
  const one = (l: FeeLine) => `${l.feeName} (${l.priceKind}): "${l.quote.replace(/\s+/g, ' ')}"`;
  return k.institutions.flatMap(({ institutionId: id }) => {
    const reader = fees.filter((f) => f.institutionId === id);
    const j = judgeInstitution(key.filter((l) => l.institutionId === id), reader);
    return j.unscored.map((u) => `${id}  fee ${one(reader[u.r])}\n${' '.repeat(String(id).length)}  key ${one(j.unscoredKey[u.k])}`);
  });
}

export function report(k: KeyFile, fees: FeeLine[], feesLabel: string, byInstitution: boolean, listUnscored = false): string {
  const { total, byInstitution: per } = score(keyFeeLines(k), fees);
  const cov = coverage(k, fees);
  const verdict = (x: number | null, gate: number, r: [number, number] | null) =>
    x == null ? 'no data' : r && r[0] >= gate ? 'PASS' : x >= gate ? 'pass, but the range dips under the gate' : 'FAIL';
  const out = [
    `Key:  ${k.name} (${k.kind}, ${k.status}), ${k.institutions.length} institutions, ${total.keyLines} scored lines`,
    `Fees: ${feesLabel}, ${fees.filter((f) => k.institutions.some((i) => i.institutionId === f.institutionId)).length} fees for these institutions`,
    '',
    `Precision ${pct(total.precision).padStart(6)}  (95% range ${range(total.precisionInterval)})  gate ${GATE.precision * 100}%: ${verdict(total.precision, GATE.precision, total.precisionInterval)}`,
    `Recall    ${pct(total.recall).padStart(6)}  (95% range ${range(total.recallInterval)})  gate ${GATE.recall * 100}%: ${verdict(total.recall, GATE.recall, total.recallInterval)}`,
    `Coverage  ${pct(cov.share).padStart(6)}  (${cov.covered} of ${cov.institutions} institutions have any fee)`,
    '',
    `Matched ${total.matched}, wrong price ${total.wrongPrice}, extra ${total.extra}, missed ${total.missed}, ` +
      `consumer/business mix-ups ${total.audienceMixUps}, unit differences ${total.unitMismatches}`,
    `Judged against an unscored key line ${total.againstUnscored} (left out of precision; --list-unscored lists them); ` +
      `precision if every one were an error ${pct(total.precisionWorstCase)}`,
  ];
  if (listUnscored) out.push('', 'Fees judged against a key line with no scorable price:', ...unscoredList(k, fees));
  if (byInstitution) {
    out.push('', 'Institution                                   Key  Fees   Prec  Recall');
    const name = new Map(k.institutions.map((i) => [i.institutionId, i.name]));
    for (const [id, s] of per as Map<number, Score>) {
      out.push(`${`${id} ${name.get(id) ?? ''}`.slice(0, 44).padEnd(44)} ${String(s.keyLines).padStart(4)} ${String(s.readerFees).padStart(5)} ${pct(s.precision).padStart(6)} ${pct(s.recall).padStart(7)}`);
    }
  }
  return out.join('\n');
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    key: { type: 'string' }, fees: { type: 'string' }, 'by-institution': { type: 'boolean' }, 'list-unscored': { type: 'boolean' },
  } });
  if (!values.key || !values.fees) {
    console.error('usage: node src/deming/score-cli.ts --key <key.json> --fees <fees.json> [--by-institution] [--list-unscored]');
    process.exit(2);
  }
  const k = loadKey(values.key);
  const problems = validateKey(k);
  if (problems.length) {
    console.error(`The key has ${problems.length} problem(s); it cannot be scored against:\n- ${problems.slice(0, 20).join('\n- ')}`);
    process.exit(1);
  }
  const fees = readerFees(JSON.parse(readFileSync(values.fees, 'utf8')));
  const warning = familyWarning(fees);
  if (warning) console.error(warning);
  console.log(report(k, fees, values.fees, Boolean(values['by-institution']), Boolean(values['list-unscored'])));
}
