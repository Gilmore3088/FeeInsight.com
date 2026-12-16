// Reuse an earlier run's Knox reads, so a cycle whose later stage failed (Darwin refused by the
// provider, say) is finished without paying Knox again. Plain code, no model call. The reads are
// used only when they are exactly this cycle's: the same Knox prompt and fee-page picker, and the
// same documents (a stored file's id comes from its bytes, so the same id is the same text).
// Anything else throws and nothing is run.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FeeToCheck } from '../darwin/check.ts';
import { familyFeeLines } from '../fees/record.ts';
import type { Doc, KnoxOut } from './stages.ts';

export interface SavedKnox {
  runId: string;
  prompt: string;
  feePages: string;
  records: FeeToCheck[];
  documents: Record<string, unknown>[];
}

/** Reads knox-records.json and knox-report.json from an earlier run's folder. */
export function loadSavedKnox(runFolder: string): SavedKnox {
  const read = (name: string) => JSON.parse(readFileSync(join(runFolder, name), 'utf8'));
  const report = read('knox-report.json');
  return {
    runId: String(report.runId), prompt: String(report.prompt), feePages: String(report.feePages),
    records: read('knox-records.json') as FeeToCheck[], documents: report.documents ?? [],
  };
}

const firstFew = (ids: number[]) => ids.slice(0, 5).join(', ') + (ids.length > 5 ? ` and ${ids.length - 5} more` : '');

/** The saved reads as this cycle's Knox output, or an error naming why they are not this cycle's. */
export function reuseKnox(saved: SavedKnox, docs: Doc[], prompt: string, feePages: string): KnoxOut {
  if (saved.prompt !== prompt || saved.feePages !== feePages) {
    throw new Error(`run ${saved.runId}'s Knox read with ${saved.prompt} and ${saved.feePages}; `
      + `this cycle's Knox is ${prompt} and ${feePages}, so its reads cannot be reused`);
  }
  const here = new Set(docs.map((d) => d.textId));
  const read = new Set(saved.documents.map((d) => Number(d.textId)));
  const notRead = [...here].filter((id) => !read.has(id));
  const gone = [...read].filter((id) => !here.has(id));
  const stray = [...new Set(saved.records.map((r) => r.record.sourceDocumentId))].filter((id) => !here.has(id));
  const problems = [
    notRead.length ? `${notRead.length} document(s) of this cycle were not read in run ${saved.runId}: ${firstFew(notRead)}` : '',
    gone.length ? `${gone.length} document(s) read in run ${saved.runId} are not in this cycle: ${firstFew(gone)}` : '',
    stray.length ? `fees from ${stray.length} document(s) not in this cycle: ${firstFew(stray)}` : '',
  ].filter(Boolean);
  if (problems.length) throw new Error(`Knox's reads from run ${saved.runId} cannot be reused: ${problems.join('; ')}`);
  const fees = familyFeeLines(saved.records);
  return {
    records: saved.records, fees, documents: saved.documents, failures: [],
    counts: { documents: docs.length, read: read.size, feesKept: fees.length, callsMade: 0 },
  };
}
