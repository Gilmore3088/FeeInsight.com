// Read-only re-score of a saved Atlas run under Hamilton's schedules rule
// (src/hamilton/publish-sources.ts). No model call, no network, nothing written.
//   node scripts/schedules-rescore.ts --run <atlas run folder> --key <practice key.json>
//     [--magellan <Magellan's folder>]
// Prints the score on every fee Darwin kept against the whole key beside the final score: fees
// from the documents each institution publishes from, against the key cut to those documents
// (src/deming/scope.ts). A saved run holds Darwin's verdicts after its twin rule only, so a fee it
// marked `twin` is read back as kept (`confirmed`); the rule then re-applies the twin rule.
// Magellan's labels come from its state.json when given (newer than the run's), else the run's.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Verdict } from '../src/darwin/check.ts';
import { loadKey } from '../src/deming/key-file.ts';
import { scopeKey, type InstitutionDocuments } from '../src/deming/scope.ts';
import { familyFeeLines } from '../src/fees/record.ts';
import { summarize } from '../src/atlas/stages.ts';
import { fileIdOf } from '../src/atlas/fetch.ts';
import { loadState } from '../src/magellan/store.ts';
import { choosePublishSources } from '../src/hamilton/publish-sources.ts';
import type { DocumentInfo } from '../src/hamilton/rule.ts';

const { values } = parseArgs({ options: { run: { type: 'string' }, key: { type: 'string' }, magellan: { type: 'string' } } });
if (!values.run || !values.key) {
  console.error('usage: --run <atlas run folder> --key <practice key.json> [--magellan <folder>]');
  process.exit(2);
}
const read = (name: string) => JSON.parse(readFileSync(join(values.run!, name), 'utf8'));
const key = loadKey(values.key);
const twinned = read('darwin-verdicts.json') as Verdict[];
const verdicts = twinned.map((v): Verdict => (v.reason === 'twin' ? { ...v, verdict: 'kept', reason: 'confirmed' } : v));
const docs = read('documents.json') as Record<string, DocumentInfo>;
if (values.magellan) {
  for (const d of loadState(values.magellan).documents) {
    const id = fileIdOf(d.institutionId, d.contentSha256);
    if (docs[id]) docs[id] = { ...docs[id], role: d.role };
  }
}
const urls = new Map<number, string | null>();
for (const f of read('magellan-files.json') as { sourceDocumentId: number; url?: string }[]) urls.set(f.sourceDocumentId, f.url ?? null);
for (const f of read('supplied-files.json') as { sourceDocumentId: number; url?: string }[]) urls.set(f.sourceDocumentId, f.url ?? null);
const practice = (v: Verdict) => docs[v.record.sourceDocumentId]?.origin !== 'casebook';
const m = choosePublishSources(verdicts, docs);
const runDoc = (textId: number) => ({ textId, url: urls.get(textId) ?? null });
const scoped = scopeKey(key, new Map<number, InstitutionDocuments>(m.institutions.map((i) =>
  [i.institutionId, { publishing: i.documents.map(runDoc), setAside: i.setAside.map(runDoc) }])));
const all = summarize(key, familyFeeLines(twinned.filter(practice)));
const final = summarize(scoped.key, familyFeeLines(m.published.filter(practice)));
const pct = (x: number | null) => (x == null ? 'n/a' : `${(100 * x).toFixed(1)}%`);
const row = (name: string, s: typeof all) => console.log(`${name.padEnd(14)} P ${pct(s.precision)}  `
  + `R ${pct(s.recall)}  C ${pct(s.coverage)}  key ${s.keyLines}  fees ${s.readerFees}  matched ${s.matched}  extra ${s.extra}`);
row('all sources', all);
row('final', final);
const by = (b: string) => m.institutions.filter((i) => i.basis === b).length;
console.log(`institutions ${m.institutions.length}: from schedules ${by('schedules')}, from pages ${by('pages')}; `
  + `fees set aside ${m.setAside.length}; key lines left out ${scoped.linesLeftOut} (${scoped.documentsLeftOut} documents); repeats folded ${scoped.repeatsFolded}`);
