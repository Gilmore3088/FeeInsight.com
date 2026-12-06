// Read-only re-score of a saved Atlas run under Hamilton's one-source rule
// (src/hamilton/main-source.ts). No model call, no network, nothing written.
//   node scripts/main-source-rescore.ts --run <atlas run folder> --key <practice key.json>
//     [--magellan <Magellan's folder>]
// Prints the final score on every fee Darwin kept (what the run scored) beside the score on fees
// from each institution's main source only. Magellan's labels come from its state.json today, so
// a label changed since the run is read as it is now; the run record of a new run keeps them.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Verdict } from '../src/darwin/check.ts';
import { loadKey } from '../src/deming/key-file.ts';
import { familyFeeLines } from '../src/fees/record.ts';
import { summarize } from '../src/atlas/stages.ts';
import { fileIdOf } from '../src/atlas/fetch.ts';
import { loadState } from '../src/magellan/store.ts';
import { chooseMainSources, type SourceInfo } from '../src/hamilton/main-source.ts';

const { values } = parseArgs({ options: {
  run: { type: 'string' }, key: { type: 'string' }, magellan: { type: 'string' },
} });
if (!values.run || !values.key) {
  console.error('usage: --run <atlas run folder> --key <practice key.json> [--magellan <folder>]');
  process.exit(2);
}
const read = (name: string) => JSON.parse(readFileSync(join(values.run!, name), 'utf8'));
const key = loadKey(values.key);
const verdicts = read('darwin-verdicts.json') as Verdict[];
const docs = read('documents.json') as Record<string, SourceInfo>;
if (values.magellan) {
  for (const d of loadState(values.magellan).documents) {
    const id = fileIdOf(d.institutionId, d.contentSha256);
    if (docs[id]) docs[id] = { ...docs[id], role: d.role };
  }
}
const practice = (v: Verdict) => docs[v.record.sourceDocumentId]?.origin !== 'casebook';
const m = chooseMainSources(verdicts, docs);
const all = summarize(key, familyFeeLines(verdicts.filter(practice)));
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
const byWhy = new Map<string, number>();
for (const x of many) {
  const k = x.why.replace(/\s*\(.*\)/, '');
  byWhy.set(k, (byWhy.get(k) ?? 0) + 1);
}
for (const [why, n] of byWhy) console.log(`  ${n}  ${why}`);
