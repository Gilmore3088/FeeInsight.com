// One Magellan run over a list of institutions, one at a time. For each: skip it when it is
// blocked for automation (a person clears that) or fresh; re-fetch it when a source is over 90
// days old; search again when the find method changed and the last search came up short;
// otherwise find. The state, the review list and the run file are written together
// after every institution, so a stopped run loses nothing and they never disagree. Plain code
// around the agent.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProviderLimitError, SpendCapError, SpendPausedError } from '../model/wrapper.ts';
import { findSources, MAGELLAN_FIND_METHOD, refreshSources, type InstitutionReport, type MagellanContext } from './find.ts';
import { reviewList, saveState, visitFor, type InstitutionInput } from './store.ts';

export interface RunReport {
  runId: string;
  institutions: (InstitutionReport | { id: number; visit: string; note: string })[];
  stoppedBy: string | null;
}

export const runFileOf = (outDir: string, runId: string) => join(outDir, 'runs', `${runId.replace(/[:.]/g, '-')}.json`);

/** Writes state.json, review-list.json and runs/<run id>.json (with every request so far). */
export function saveRun(ctx: MagellanContext, report: RunReport, meta: object = {}): void {
  saveState(ctx.outDir, ctx.state);
  writeFileSync(join(ctx.outDir, 'review-list.json'), JSON.stringify(reviewList(ctx.state), null, 1));
  mkdirSync(join(ctx.outDir, 'runs'), { recursive: true });
  writeFileSync(runFileOf(ctx.outDir, ctx.runId), JSON.stringify({ ...report, ...meta, fetches: ctx.fetcher.log }, null, 1));
}

export async function runMagellan(ctx: MagellanContext, list: InstitutionInput[], log: (s: string) => void = () => {},
  meta: () => object = () => ({})): Promise<RunReport> {
  const report: RunReport = { runId: ctx.runId, institutions: [], stoppedBy: null };
  for (const inst of list) {
    const visit = visitFor(ctx.state, inst.id, ctx.now(), MAGELLAN_FIND_METHOD);
    if (visit === 'blocked' || visit === 'fresh') {
      report.institutions.push({ id: inst.id, visit, note: visit === 'blocked'
        ? 'blocked for automation; on the review list until a person supplies the source'
        : 'checked within 90 days; nothing to do' });
      continue;
    }
    try {
      const before = ctx.state.institutions[String(inst.id)]?.findMethod ?? 'none stamped';
      const r = visit === 'refresh' ? await refreshSources(ctx, inst)
        : await findSources(ctx, inst, visit, visit === 'refind'
          ? `the find method changed (${before} -> ${MAGELLAN_FIND_METHOD})` : undefined);
      report.institutions.push(r);
      log(`${inst.id}: ${r.visit} -> ${r.status}, ${r.stored.length} stored, ${r.fetches} fetches, ${r.turns} turns, $${r.costUsd.toFixed(4)}`);
    } catch (err) {
      const e = err as Error;
      report.institutions.push({ id: inst.id, visit, note: `not finished: ${e.name}: ${e.message}` });
      log(`${inst.id}: not finished (${e.name})`);
      if (err instanceof SpendCapError || err instanceof SpendPausedError || err instanceof ProviderLimitError) report.stoppedBy = e.message;
    } finally {
      saveRun(ctx, report, meta());
    }
    if (report.stoppedBy) break;
  }
  for (const inst of list.slice(report.institutions.length)) {
    report.institutions.push({ id: inst.id, visit: 'none', note: `not reached: the run stopped (${report.stoppedBy})` });
  }
  saveRun(ctx, report, meta());
  return report;
}
