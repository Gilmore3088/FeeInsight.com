// One Magellan run over a list of institutions, one at a time. For each: skip it when it is
// blocked for automation (a person clears that) or fresh; re-fetch it when a source is over 90
// days old; otherwise find. The state is saved after every institution, so a stopped run loses
// nothing. Plain code around the agent.

import { SpendCapError, SpendPausedError } from '../model/wrapper.ts';
import { findSources, refreshSources, type InstitutionReport, type MagellanContext } from './find.ts';
import { saveState, visitFor, type InstitutionInput } from './store.ts';

export interface RunReport {
  runId: string;
  institutions: (InstitutionReport | { id: number; visit: string; note: string })[];
  stoppedBy: string | null;
}

export async function runMagellan(ctx: MagellanContext, list: InstitutionInput[], log: (s: string) => void = () => {}): Promise<RunReport> {
  const report: RunReport = { runId: ctx.runId, institutions: [], stoppedBy: null };
  for (const inst of list) {
    const visit = visitFor(ctx.state, inst.id, ctx.now());
    if (visit === 'blocked' || visit === 'fresh') {
      report.institutions.push({ id: inst.id, visit, note: visit === 'blocked'
        ? 'blocked for automation; on the review list until a person supplies the source'
        : 'checked within 90 days; nothing to do' });
      continue;
    }
    try {
      const r = visit === 'refresh' ? await refreshSources(ctx, inst) : await findSources(ctx, inst);
      report.institutions.push(r);
      log(`${inst.id}: ${r.visit} -> ${r.status}, ${r.stored.length} stored, ${r.fetches} fetches, ${r.turns} turns, $${r.costUsd.toFixed(4)}`);
    } catch (err) {
      const e = err as Error;
      report.institutions.push({ id: inst.id, visit, note: `not finished: ${e.name}: ${e.message}` });
      log(`${inst.id}: not finished (${e.name})`);
      if (err instanceof SpendCapError || err instanceof SpendPausedError) { report.stoppedBy = e.message; break; }
    } finally {
      saveState(ctx.outDir, ctx.state);
    }
  }
  for (const inst of list.slice(report.institutions.length)) {
    report.institutions.push({ id: inst.id, visit: 'none', note: `not reached: the run stopped (${report.stoppedBy})` });
  }
  return report;
}
