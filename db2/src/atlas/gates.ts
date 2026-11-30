// The gates from PLAN.md, the comparison with the previous run, and the issue drafts Atlas
// writes when something needs a person. Plain code, no model, no network: drafts are files,
// and a later step decides whether to file them.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Drop, GateResult, Metric, RunRecord, ScoreSummary } from './record.ts';

/** PLAN.md, "The bar": precision 97%, recall 85%, coverage 90%. */
export const GATES: Record<Metric, number> = { precision: 0.97, recall: 0.85, coverage: 0.9 };
/** PLAN.md, "The bar": no drop of more than 1 point from one run to the next. */
export const MAX_DROP_POINTS = 1;

const METRICS: Metric[] = ['precision', 'recall', 'coverage'];
const pts = (x: number | null) => (x == null ? 'no data' : `${(100 * x).toFixed(1)}%`);

/** Each gate against the point value. No score means every gate fails: unknown is not a pass. */
export function checkGates(s: ScoreSummary | null): GateResult[] {
  return METRICS.map((metric) => {
    const value = s ? s[metric] : null;
    return { metric, value, gate: GATES[metric], pass: value != null && value >= GATES[metric] };
  });
}

/** The latest earlier run on the same key that got as far as a score. */
export function previousRun(runsDir: string, keyName: string, beforeRunId: string): RunRecord | null {
  if (!existsSync(runsDir)) return null;
  const runs: RunRecord[] = [];
  for (const f of readdirSync(runsDir)) {
    if (!f.endsWith('.json')) continue;
    try {
      const r = JSON.parse(readFileSync(join(runsDir, f), 'utf8')) as RunRecord;
      if (r.runId !== beforeRunId && r.key?.name === keyName && r.score?.final && r.finishedAt) runs.push(r);
    } catch {
      // Not a run record (or a damaged one): it is not compared with, and the next run still is.
    }
  }
  runs.sort((a, b) => a.finishedAt.localeCompare(b.finishedAt));
  return runs.at(-1) ?? null;
}

/** Every metric that fell by more than MAX_DROP_POINTS since the previous run. */
export function drops(previous: ScoreSummary | null, now: ScoreSummary | null): Drop[] {
  if (!previous || !now) return [];
  const out: Drop[] = [];
  for (const metric of METRICS) {
    const p = previous[metric], n = now[metric];
    if (p == null || n == null) continue;
    const points = Math.round((p - n) * 1000) / 10;
    if (points > MAX_DROP_POINTS) out.push({ metric, previous: p, now: n, points });
  }
  return out;
}

export interface IssueDraft { slug: string; title: string; body: string }

/** The drafts for one run: one per stage that failed or stopped, one for failed gates, one for
 * drops. Each says what happened, in plain words, and where the run record is. */
export function issueDrafts(r: RunRecord, recordPath: string): IssueDraft[] {
  const drafts: IssueDraft[] = [];
  const foot = `\n\nRun: ${r.runId}. Full record: ${recordPath}. Written by Atlas; not filed.`;
  for (const s of r.stages) {
    if (s.status === 'stopped' && r.stoppedAt) {
      drafts.push({
        slug: `${s.name}-stopped`,
        title: `Atlas: the cycle stopped at the spend ${r.stoppedAt.reason} during ${s.name}`,
        body: `The cycle stopped in ${s.name} because the model wrapper refused a call: ${r.stoppedAt.message}\n` +
          `Spent so far: $${r.stoppedAt.spentUsd.toFixed(4)}. The stages after it did not run, and there is no score for this run. ` +
          'A person decides whether to raise the pause point or wait for next week.' + foot,
      });
    }
    if (s.status === 'failed') {
      const list = s.failures.slice(0, 30).map((f) => `- ${f.item}: ${f.detail}`).join('\n');
      const more = s.failures.length > 30 ? `\n- and ${s.failures.length - 30} more in the run record` : '';
      drafts.push({
        slug: `${s.name}-failed`,
        title: `Atlas: ${s.name} had ${s.failures.length} failure${s.failures.length === 1 ? '' : 's'} in the weekly cycle`,
        body: `${s.note ? `${s.note}\n\n` : ''}What went wrong:\n${list}${more}` + foot,
      });
    }
  }
  const failedGates = r.gates.filter((g) => !g.pass);
  if (failedGates.length && !r.stoppedAt) {
    drafts.push({
      slug: 'gates-failed',
      title: `Atlas: ${failedGates.map((g) => g.metric).join(', ')} under the gate on ${r.key?.name ?? 'the practice key'}`,
      body: 'The final fees (after Darwin) were scored by Deming on the practice key.\n' +
        r.gates.map((g) => `- ${g.metric}: ${pts(g.value)} against a gate of ${pts(g.gate)}: ${g.pass ? 'pass' : 'FAIL'}`).join('\n') + foot,
    });
  }
  if (r.comparison.drops.length) {
    drafts.push({
      slug: 'score-dropped',
      title: `Atlas: the score dropped by more than ${MAX_DROP_POINTS} point since the last run`,
      body: `Compared with run ${r.comparison.previousRunId}:\n` +
        r.comparison.drops.map((d) => `- ${d.metric}: ${pts(d.previous)} to ${pts(d.now)}, down ${d.points} points`).join('\n') +
        '\nTwo runs of one version have differed by about 2 points before (PLAN.md), so check whether anything changed.' + foot,
    });
  }
  return drafts;
}

export function writeIssueDrafts(issuesDir: string, runId: string, drafts: IssueDraft[]): string[] {
  if (!drafts.length) return [];
  mkdirSync(issuesDir, { recursive: true });
  return drafts.map((d) => {
    const path = join(issuesDir, `${runId}-${d.slug}.md`);
    writeFileSync(path, `# ${d.title}\n\n${d.body}\n`);
    return path;
  });
}
