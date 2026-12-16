// Reuse an earlier run's Knox reads when they are exactly what this cycle's Knox would read; else
// throw. What "exactly" means, check by check, is in docs/atlas.md.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FeeToCheck } from '../darwin/check.ts';
import { familyFeeLines } from '../fees/record.ts';
import { QUOTE_CHECK_VERSION } from '../fees/quote-check.ts';
import { publishingDocuments } from '../hamilton/publish-sources.ts';
import type { DocumentInfo } from '../hamilton/rule.ts';
import { FEE_PAGES_VERSION } from '../knox/fee-pages.ts';
import { KNOX_PROMPT_VERSION } from '../knox/prompt.ts';
import { CONVERTER_VERSION } from '../rosetta/convert.ts';
import { FILE_ID_BASE } from './record.ts';
import type { Doc, KnoxOut } from './stages.ts';

type Row = Record<string, unknown>;
export interface SavedKnox {
  runId: string; model: string; knoxStatus: string; versions: Record<string, string>;
  records: FeeToCheck[]; documents: Row[]; sources: Record<string, DocumentInfo>; // knox-report rows; documents.json
}
export const KNOX_READ_VERSIONS: Record<string, string> = { knoxPrompt: KNOX_PROMPT_VERSION, knoxFeePages: FEE_PAGES_VERSION,
  converter: CONVERTER_VERSION, quoteCheck: QUOTE_CHECK_VERSION };

/** Reads an earlier run: its record (<folder>.json) and its folder's Knox and documents files. */
export function loadSavedKnox(runFolder: string): SavedKnox {
  const read = (path: string) => JSON.parse(readFileSync(path, 'utf8')), record = read(`${runFolder.replace(/\/+$/, '')}.json`);
  const knox = (record.stages ?? []).find((s: { name: string }) => s.name === 'knox');
  return {
    runId: String(record.runId), model: String(record.model), knoxStatus: String(knox?.status ?? 'missing'),
    versions: record.versions ?? {}, records: read(join(runFolder, 'knox-records.json')),
    documents: read(join(runFolder, 'knox-report.json')).documents ?? [], sources: read(join(runFolder, 'documents.json')),
  };
}

const few = (ids: number[]) => ids.slice(0, 5).join(', ') + (ids.length > 5 ? ` and ${ids.length - 5} more` : '');
const wasRead = (d: Row) => typeof d.kept === 'number' && !String(d.note ?? '').startsWith('not read');
const count = (ids: number[], what: string) => (ids.length ? [`${ids.length} document(s) ${what}: ${few(ids)}`] : []);

/** What makes the earlier run's reads unusable, known before this cycle fetches anything. */
export function savedKnoxProblems(saved: SavedKnox, model: string): string[] {
  return [
    ...(saved.knoxStatus !== 'ok' ? [`its Knox stage was ${saved.knoxStatus}, not ok`] : []),
    ...count(saved.documents.filter((d) => !wasRead(d)).map((d) => Number(d.textId)), 'were not read'),
    ...(saved.model !== model ? [`it read with model ${saved.model}, this cycle uses ${model}`] : []),
    ...Object.entries(KNOX_READ_VERSIONS).filter(([k, v]) => saved.versions[k] !== v)
      .map(([k, v]) => `its ${k} was ${saved.versions[k] ?? 'not recorded'}, this code's is ${v}`),
  ];
}

const publishing = (docs: Record<string, DocumentInfo>) => new Set(publishingDocuments(docs).flatMap((i) => i.documents));

/** The saved reads as this cycle's Knox output, or an error naming why they are not this cycle's. */
export function reuseKnox(saved: SavedKnox, docs: Doc[], sources: Record<string, DocumentInfo>, model: string): KnoxOut {
  const here = new Map(docs.map((d) => [d.textId, d])), rows = new Map(saved.documents.map((d) => [Number(d.textId), d]));
  const changed = [...here].filter(([id, d]) => rows.has(id) && id < FILE_ID_BASE
    && (rows.get(id)!.sourceSha ? rows.get(id)!.sourceSha !== d.source.fileSha256 : sources[id]?.origin !== 'casebook'));
  const before = publishing(saved.sources), now = publishing(sources);
  const problems = [
    ...savedKnoxProblems(saved, model),
    ...count([...here.keys()].filter((id) => !rows.has(id)), 'of this cycle were not read in it'),
    ...count([...rows.keys()].filter((id) => !here.has(id)), 'it read are not in this cycle'),
    ...count([...new Set(saved.records.map((r) => r.record.sourceDocumentId))].filter((id) => !here.has(id)), 'it has fees from are not in this cycle'),
    ...count(changed.map(([id]) => id), 'may have other text now'),
    ...count([...new Set([...before, ...now])].filter((id) => before.has(id) !== now.has(id)),
      'changed whether they are published from'),
  ];
  if (problems.length) throw new Error(`Knox's reads from run ${saved.runId} cannot be reused: ${problems.join('; ')}`);
  const fees = familyFeeLines(saved.records), dropped = saved.documents.reduce((n, d) => n + (Array.isArray(d.dropped) ? d.dropped.length : 0), 0);
  return { records: saved.records, fees, documents: saved.documents, failures: [], counts: {
    documents: docs.length, read: rows.size, notRead: 0, notReached: 0, feesKept: fees.length,
    feesDroppedByQuoteCheck: dropped, callsMade: 0,
  } };
}
