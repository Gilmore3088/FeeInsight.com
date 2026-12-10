// The Magellan stage: Atlas runs Magellan's own run over a list of institutions, through the
// cycle's one capped wrapper, and hands each institution's current stored files to Rosetta.
// Atlas does no finding or fetching of its own; the fetcher is Magellan's (robots.txt, an honest
// User-Agent with the operator's contact, refusals respected). Plain code, no model.

import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { runFileOf, runMagellan } from '../magellan/run.ts';
import {
  currentDocuments, loadState, reviewList, type InstitutionInput,
} from '../magellan/store.ts';
import { createFetcher, nodeHttpGet, userAgent, type HttpGet } from '../magellan/fetcher.ts';
import { MAGELLAN_FIND_METHOD } from '../magellan/find.ts';
import { MAGELLAN_PROMPT_VERSION } from '../magellan/prompt.ts';
import { FILE_ID_BASE, type Failure, type FetchStage, type FileDocument } from './record.ts';

const HASH_HEX = 10;
/** A stored file's id: in its own range (from FILE_ID_BASE up), from the institution and the
 * file's hash. The same file of the same institution keeps its id from run to run; the same
 * bytes stored for two institutions get two ids, so their fees never mix. */
export function fileIdOf(institutionId: number, contentSha256: string): number {
  const h = createHash('sha256').update(`${institutionId}:${contentSha256}`).digest('hex');
  return FILE_ID_BASE + Number.parseInt(h.slice(0, HASH_HEX), 16);
}

/** Magellan writes the error's name into an unfinished institution's note. */
const STOP_NAMES = /SpendCapError|SpendPausedError|CycleStoppedError|ProviderLimitError/;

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
  contact: string;          // the operator's email or web address, named in the User-Agent
  http?: HttpGet;           // tests pass a fake web; otherwise Magellan's plain HTTPS getter
  clock?: { now: () => number; sleep: (ms: number) => Promise<void> };
}

/** Magellan for one cycle. Institutions it skips (blocked, or checked within 90 days) still hand
 * on their current files, so Rosetta always gets every institution's sources. */
export function magellanStage(input: MagellanStageInput): FetchStage {
  // The fetcher is built here, from the contact, so no path can fetch without one.
  const clock = input.clock ?? {
    now: () => Date.now(),
    sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  };
  const fetcher = createFetcher({
    http: input.http ?? nodeHttpGet(), userAgent: userAgent(input.contact),
    now: clock.now, sleep: clock.sleep,
  });
  return async (ctx) => {
    const state = loadState(input.outDir);
    const mctx = {
      fetcher, client: ctx.client, model: ctx.model, runId: ctx.runId,
      outDir: input.outDir, state, now: ctx.now,
    };
    const meta = () => ({ prompt: MAGELLAN_PROMPT_VERSION, findMethod: MAGELLAN_FIND_METHOD, model: ctx.model });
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
      sourceDocumentId: fileIdOf(d.institutionId, d.contentSha256), institutionId: d.institutionId,
      filePath: join(input.outDir, d.storagePath), format: d.format, fetchedAt: d.fetchedAt, url: d.url,
      role: d.role,
    }));
    const visits = visitCounts(report.institutions);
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

/** Counts Magellan's visits by kind (find, refind, refresh, refresh_then_find, fresh, blocked,
 * none), as visit_<kind>. The kind is a short fixed word; why is in each report's visitReason. */
export function visitCounts(institutions: { visit: string }[]): Record<string, number> {
  const visits: Record<string, number> = {};
  for (const r of institutions) {
    const kind = /^[a-z_]+$/.test(r.visit) ? r.visit : 'other';
    visits[`visit_${kind}`] = (visits[`visit_${kind}`] ?? 0) + 1;
  }
  return visits;
}
