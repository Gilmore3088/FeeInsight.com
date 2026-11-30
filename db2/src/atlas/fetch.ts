// The Magellan stage: Atlas runs Magellan's own run over a list of institutions, through the
// cycle's one capped wrapper, and hands each institution's current stored files to Rosetta.
// Atlas does no finding or fetching of its own; the fetcher is Magellan's (robots.txt, an honest
// User-Agent with the operator's contact, refusals respected). Plain code, no model.

import { join } from 'node:path';
import { runFileOf, runMagellan } from '../magellan/run.ts';
import {
  currentDocuments, loadState, reviewList, type InstitutionInput,
} from '../magellan/store.ts';
import type { Fetcher } from '../magellan/fetcher.ts';
import { MAGELLAN_PROMPT_VERSION } from '../magellan/prompt.ts';
import type { Failure, FetchStage, FileDocument } from './record.ts';

/** Stored files get ids in their own range, from the file's hash, so the same bytes keep the
 * same id from run to run and never meet a stored text id from the read-only copy. */
export const FILE_ID_BASE = 1_000_000_000_000;
const HASH_HEX = 10;
export const fileIdOf = (sha256: string) =>
  FILE_ID_BASE + Number.parseInt(sha256.slice(0, HASH_HEX), 16);

/** Magellan writes the error's name into an unfinished institution's note. */
const STOP_NAMES = /SpendCapError|SpendPausedError|CycleStoppedError/;

/** Every problem with an institution list, in plain words. Empty means it can be run. */
export function checkInstitutionList(list: unknown): string[] {
  if (!Array.isArray(list)) return ['the institution list is not a list'];
  const bad = list.filter((i) => !Number.isInteger(i?.id) || typeof i?.name !== 'string'
    || typeof i?.homeUrl !== 'string');
  return bad.length ? [`${bad.length} entries need a whole-number id, a name and a homeUrl`] : [];
}

export interface MagellanStageInput {
  list: InstitutionInput[];
  outDir: string;           // Magellan's own folder: state.json, files/, review-list.json, runs/
  fetcher: Fetcher;
}

/** Magellan for one cycle. Institutions it skips (blocked, or checked within 90 days) still hand
 * on their current files, so Rosetta always gets every institution's sources. */
export function magellanStage(input: MagellanStageInput): FetchStage {
  return async (ctx) => {
    const state = loadState(input.outDir);
    const mctx = {
      fetcher: input.fetcher, client: ctx.client, model: ctx.model, runId: ctx.runId,
      outDir: input.outDir, state, now: ctx.now,
    };
    const meta = () => ({ prompt: MAGELLAN_PROMPT_VERSION, model: ctx.model });
    const report = await runMagellan(mctx, input.list, () => {}, meta);

    const failures: Failure[] = [];
    let problems = 0;
    for (const r of report.institutions) {
      if ('problems' in r) problems += r.problems.length;
      const note = 'note' in r ? r.note : '';
      // A stop is recorded by Atlas's guard; anything else left unfinished is a failure.
      const stop = STOP_NAMES.test(note);
      if (note.startsWith('not finished') && !stop) {
        failures.push({ item: `institution ${r.id}`, detail: note });
      }
    }
    const docs = input.list.flatMap((inst) => currentDocuments(state, inst.id));
    const files: FileDocument[] = docs.map((d) => ({
      sourceDocumentId: fileIdOf(d.contentSha256), institutionId: d.institutionId,
      filePath: join(input.outDir, d.storagePath), format: d.format,
    }));
    const visits: Record<string, number> = {};
    for (const r of report.institutions) {
      const name = `visit_${r.visit}`;
      visits[name] = (visits[name] ?? 0) + 1;
    }
    return {
      files, failures, stoppedBy: report.stoppedBy,
      counts: {
        institutions: input.list.length, fetchProblems: problems,
        reviewList: reviewList(state).length, ...visits,
      },
      outputs: {
        state: join(input.outDir, 'state.json'), reviewList: join(input.outDir, 'review-list.json'),
        run: runFileOf(input.outDir, ctx.runId),
      },
    };
  };
}
