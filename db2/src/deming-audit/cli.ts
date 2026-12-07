// Run Deming's step audit on a run folder Atlas already wrote. Run from db2/.
//   node src/deming-audit/cli.ts --run <out/atlas/runs/<run id>> --key <practice key.json> --texts <texts.json>
// texts.json is the stored texts the run read (when it read stored texts) and the key was recorded
// from. Stored files come from the run's magellan-files.json and are converted again by Rosetta.
// Writes audit.json and audit.md into the run folder. Practice key only. No model call.

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { loadKey } from '../deming/key-file.ts';
import { convertSource, type StandardSource } from '../rosetta/convert.ts';
import { storedTextSource } from '../rosetta/stored-text.ts';
import { auditRun } from './audit.ts';
import { writeAudit } from './report.ts';

const { values } = parseArgs({ options: { run: { type: 'string' }, key: { type: 'string' }, texts: { type: 'string' } } });
if (!values.run || !values.key || !values.texts) {
  console.error('usage: --run <run folder> --key <practice key.json> --texts <texts.json>');
  process.exit(2);
}
const keyPath = realpathSync(values.key);
if (/\/Code\/private(\/|$)/i.test(keyPath) || /sealed/i.test(keyPath)) {
  console.error('the audit runs only on the practice key; this path looks like the sealed key and is not opened');
  process.exit(2);
}
const key = loadKey(keyPath);
if (key.kind !== 'dev') { console.error(`the audit runs only on the practice key (kind "dev"); this key is "${key.kind}"`); process.exit(2); }

const dir = values.run.replace(/\/$/, '');
const read = (name: string) => JSON.parse(readFileSync(`${dir}/${name}`, 'utf8'));
const record = JSON.parse(readFileSync(`${dir}.json`, 'utf8'));
const texts = JSON.parse(readFileSync(values.texts, 'utf8'));
const documents = read('documents.json') as Record<string, { institutionId: number; origin: string }>;
const files = existsSync(`${dir}/magellan-files.json`) ? read('magellan-files.json') as { sourceDocumentId: number; filePath: string; format: any; url?: string | null }[] : [];
const fileOf = new Map(files.map((f) => [f.sourceDocumentId, f]));
// A file's address, for the precision split by source document: from the file list, or, for a run
// written before files carried one, from Magellan's state by the stored file's name.
const magellanState = record.stages?.find((s: any) => s.name === 'magellan')?.outputs?.state;
const stored = magellanState && existsSync(magellanState) ? JSON.parse(readFileSync(magellanState, 'utf8')).documents ?? [] : [];
const urlByFile = new Map<string, string>(stored.map((d: any) => [basename(d.storagePath ?? ''), d.url]));
const urlOf = (f: { filePath: string; url?: string | null }) => f.url ?? urlByFile.get(basename(f.filePath)) ?? null;

const docs: { textId: number; institutionId: number; source: StandardSource; url?: string | null }[] = [];
for (const [id, d] of Object.entries(documents)) {
  if (d.origin === 'casebook') continue;
  const textId = Number(id);
  if (d.origin === 'stored_text') {
    const t = texts[id];
    if (!t) { console.error(`stored text ${id} is not in ${values.texts}`); process.exit(2); }
    docs.push({ textId, institutionId: d.institutionId, source: storedTextSource(textId, t.text, t.pageStarts) });
  } else {
    const f = fileOf.get(textId);
    if (!f) { console.error(`stored file ${id} is not in magellan-files.json`); process.exit(2); }
    docs.push({ textId, institutionId: d.institutionId, url: urlOf(f), source: convertSource({ filePath: f.filePath, format: f.format, sourceDocumentId: textId }) });
  }
}
const magellan = record.stages?.find((s: any) => s.name === 'magellan');
const reviewPath = magellan?.outputs?.reviewList;
const notFetched = reviewPath && existsSync(reviewPath) ? JSON.parse(readFileSync(reviewPath, 'utf8')) : [];

const audit = auditRun({
  key, docs, ownTexts: texts, knox: read('knox-records.json'), reports: read('knox-report.json').documents,
  verdicts: read('darwin-verdicts.json'), notFetched, magellanRan: magellan?.status === 'ok',
  feePages: record.versions?.knoxFeePages,
});
const paths = writeAudit(dir, basename(dir), audit);
console.log(JSON.stringify({ ...audit.counts, ...audit.headline, bySource: audit.bySource }, null, 1));
console.log(`wrote ${paths.json} and ${paths.md}`);
