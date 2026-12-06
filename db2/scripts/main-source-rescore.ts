// Read-only re-score of a saved Atlas run under Hamilton's one-source rule
// (src/hamilton/main-source.ts). No model call, no network, nothing written.
//   node scripts/main-source-rescore.ts --run <atlas run folder> --key <practice key.json>
//     [--magellan <Magellan's folder>] [--publish <Hamilton's folder, for OCR confirmations>]
// Prints the final score on every fee Darwin kept (what the run scored) beside the score on fees
// from each institution's main source only, and how many institutions Hamilton would publish.
// A saved run holds Darwin's verdicts after its twin rule only, so a fee it marked `twin` is read
// back as kept (`confirmed`); the rule then re-applies the twin rule to what it keeps. Magellan's
// labels come from its state.json today; a new run's record keeps them. Holds are judged at the
// run's start time.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Verdict } from '../src/darwin/check.ts';
import { loadKey } from '../src/deming/key-file.ts';
import { familyFeeLines } from '../src/fees/record.ts';
import { summarize } from '../src/atlas/stages.ts';
import { fileIdOf } from '../src/atlas/fetch.ts';
import { loadState } from '../src/magellan/store.ts';
import { chooseMainSources } from '../src/hamilton/main-source.ts';
import { ocrConfirmationsFor } from '../src/hamilton/approvals.ts';
import { sortVerdicts, type DocumentInfo } from '../src/hamilton/rule.ts';

const { values } = parseArgs({ options: {
  run: { type: 'string' }, key: { type: 'string' }, magellan: { type: 'string' }, publish: { type: 'string' },
} });
if (!values.run || !values.key) {
  console.error('usage: --run <atlas run folder> --key <practice key.json> [--magellan <folder>] [--publish <Hamilton folder>]');
  process.exit(2);
}
const read = (name: string) => JSON.parse(readFileSync(join(values.run!, name), 'utf8'));
const key = loadKey(values.key);
const runFolder = values.run.replace(/\/+$/, '');
const record = JSON.parse(readFileSync(`${runFolder}.json`, 'utf8')) as { startedAt: string };
const now = new Date(record.startedAt);
const twinned = read('darwin-verdicts.json') as Verdict[];
// Darwin's twin rule overwrote each twin's verdict; its original reason (a flag such as
// incomplete_audience) is not saved, so a twin is read back as kept with `confirmed`.
const verdicts = twinned.map((v): Verdict => (v.reason === 'twin' ? { ...v, verdict: 'kept', reason: 'confirmed' } : v));
const docs = read('documents.json') as Record<string, DocumentInfo>;
if (values.magellan) {
  for (const d of loadState(values.magellan).documents) {
    const id = fileIdOf(d.institutionId, d.contentSha256);
    if (docs[id]) docs[id] = { ...docs[id], role: d.role };
  }
}
const practice = (v: Verdict) => docs[v.record.sourceDocumentId]?.origin !== 'casebook';
const ocrConfirmed = values.publish ? ocrConfirmationsFor(values.publish).confirmed : new Set<string>();
const m = chooseMainSources(verdicts, docs, { now, ocrConfirmed });
const all = summarize(key, familyFeeLines(twinned.filter(practice)));
const main = summarize(key, familyFeeLines(m.published.filter(practice)));
const pct = (x: number | null) => (x == null ? 'n/a' : `${(100 * x).toFixed(1)}%`);
const row = (name: string, s: typeof all) => console.log(`${name.padEnd(14)} P ${pct(s.precision)}  `
  + `R ${pct(s.recall)}  C ${pct(s.coverage)}  fees ${s.readerFees}  matched ${s.matched}  extra ${s.extra}`);
row('all sources', all);
row('main source', main);
const many = m.main.filter((x) => x.candidates > 1);
const primaries = m.main.filter((x) => x.primary).length;
console.log(`institutions ${m.main.length}, with more than one source ${many.length}; `
  + `main source is Magellan's primary for ${primaries}; fees set aside ${m.setAside.length}`);
const publishing = (vs: Verdict[]) => {
  const s = sortVerdicts(vs, docs, now, ocrConfirmed);
  return new Set([...s.fees, ...s.rates].map((f) => f.institutionId)).size;
};
console.log(`institutions Hamilton would publish: all sources ${publishing(twinned)}, main source ${publishing(m.published)}`);
const outKept = m.main.filter((x) => x.ranked.slice(1).some((c) => c.kept > x.kept));
const waitingBy: Record<string, number> = {};
for (const r of m.waiting.flatMap((h) => h.reasons)) waitingBy[r] = (waitingBy[r] ?? 0) + 1;
console.log(`institutions whose main source kept fewer fees than another document: ${outKept.length} `
  + `(${outKept.map((x) => `${x.institutionId} ${x.kept}/${Math.max(...x.ranked.map((c) => c.kept))}`).join(', ')})`);
console.log(`set-aside fees waiting in held.json: ${m.waiting.length} ${JSON.stringify(waitingBy)}`);
const byWhy = new Map<string, number>();
for (const x of many) {
  const k = x.why.replace(/\s*\(.*\)/, '');
  byWhy.set(k, (byWhy.get(k) ?? 0) + 1);
}
for (const [why, n] of byWhy) console.log(`  ${n}  ${why}`);
