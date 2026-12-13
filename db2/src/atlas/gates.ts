// The gates from PLAN.md, the comparison with the previous run, and the issue drafts Atlas
// writes when something needs a person. Plain code, no model, no network: drafts are files,
// and a later step decides whether to file them.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Drop, Failure, GateResult, Metric, RunRecord, ScoreSummary, StepDrop } from './record.ts';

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

/** What a run read: Magellan's stored files, or stored texts given to it. Step numbers are
 * compared only between runs of the same kind. */
export const inputKind = (r: Pick<RunRecord, 'stages'>) =>
  (r.stages?.find((s) => s.name === 'magellan')?.status === 'ok' ? 'magellan_files' : 'stored_texts');

/** The latest earlier complete run on the same key that got a score (and passes `also`, when
 * given). A stopped or failed run is not a fair baseline, so it is never compared with. */
export function previousRun(
  runsDir: string, keyName: string, beforeRunId: string, also: (r: RunRecord) => boolean = () => true,
): RunRecord | null {
  if (!existsSync(runsDir)) return null;
  const runs: RunRecord[] = [];
  for (const f of readdirSync(runsDir)) {
    if (!f.endsWith('.json')) continue;
    try {
      const r = JSON.parse(readFileSync(join(runsDir, f), 'utf8')) as RunRecord;
      const usable = r.status === 'complete' && r.key?.name === keyName
        && r.score?.final && r.finishedAt;
      if (usable && r.runId !== beforeRunId && also(r)) runs.push(r);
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

/** Every step number (a percentage, `...Pct`) that fell by more than MAX_DROP_POINTS since the
 * previous run. Counts are not compared: they say how many, not how well. */
export function stepDrops(
  previous: Record<string, number | null> | null | undefined, now: Record<string, number | null> | null,
): StepDrop[] {
  if (!previous || !now) return [];
  const out: StepDrop[] = [];
  for (const [step, n] of Object.entries(now)) {
    const p = previous[step];
    if (!step.endsWith('Pct') || p == null || n == null) continue;
    const points = Math.round((p - n) * 10) / 10;
    if (points > MAX_DROP_POINTS) out.push({ step, previous: p, now: n, points });
  }
  return out;
}

export interface IssueDraft { slug: string; title: string; body: string }

const SHOWN_FAILURES = 30;
function failureList(failures: Failure[]): string {
  const list = failures.slice(0, SHOWN_FAILURES).map((f) => `- ${f.item}: ${f.detail}`).join('\n');
  const more = failures.length - SHOWN_FAILURES;
  return more > 0 ? `${list}\n- and ${more} more in the run record` : list;
}

/** The drafts for one run: one per stage that failed or stopped, one for failed gates, one for
 * drops. Each says what happened, in plain words, and where the run record is. */
export function issueDrafts(r: RunRecord, recordPath: string): IssueDraft[] {
  const drafts: IssueDraft[] = [];
  const foot = `\n\nRun: ${r.runId}. Full record: ${recordPath}. Written by Atlas; not filed.`;
  for (const s of r.stages) {
    if (s.status === 'stopped' && r.stoppedAt) {
      const before = s.failures.length
        ? `\n\nWhat had already gone wrong in ${s.name}:\n${failureList(s.failures)}`
        : '';
      const limit = r.stoppedAt.reason === 'provider_limit';
      drafts.push({
        slug: `${s.name}-stopped`,
        title: limit ? `Atlas: the cycle stopped during ${s.name}: the API account's usage limit is reached`
          : `Atlas: the cycle stopped at the spend ${r.stoppedAt.reason} during ${s.name}`,
        body: `The cycle stopped in ${s.name} because ${limit ? 'the provider refused a call' : 'the model wrapper refused a call'}: `
          + `${r.stoppedAt.message}\n`
          + `The ledger total is $${r.stoppedAt.spentUsd.toFixed(4)}. The stages after it did `
          + 'not run, and there is no score for this run. '
          + (limit ? 'Our spend cap and pause are not the cause. A person raises the account limit in '
            + 'the provider console, then the run is repeated.'
            : 'The pause point is compared with the whole ledger, every earlier run included. '
            + 'A person decides whether to raise the pause point.') + before + foot,
      });
    }
    if (s.status === 'failed') {
      const n = s.failures.length;
      drafts.push({
        slug: `${s.name}-failed`,
        title: `Atlas: ${s.name} had ${n} failure${n === 1 ? '' : 's'} in the weekly cycle`,
        body: `${s.note ? `${s.note}\n\n` : ''}What went wrong:\n${failureList(s.failures)}` + foot,
      });
    }
  }
  const failedGates = r.gates.filter((g) => !g.pass);
  if (failedGates.length && !r.stoppedAt) {
    drafts.push({
      slug: 'gates-failed',
      title: `Atlas: ${failedGates.map((g) => g.metric).join(', ')} under the gate `
        + `on ${r.key?.name ?? 'the practice key'}`,
      body: 'The final fees (after Darwin) were scored by Deming on the practice key.\n' +
        r.gates.map((g) => `- ${g.metric}: ${pts(g.value)} against a gate of ${pts(g.gate)}: `
          + (g.pass ? 'pass' : 'FAIL')).join('\n') + foot,
    });
  }
  if (r.comparison.drops.length) {
    drafts.push({
      slug: 'score-dropped',
      title: `Atlas: the score dropped by more than ${MAX_DROP_POINTS} point since the last run`,
      body: `Compared with run ${r.comparison.previousRunId}:\n` +
        r.comparison.drops
          .map((d) => `- ${d.metric}: ${pts(d.previous)} to ${pts(d.now)}, down ${d.points} points`)
          .join('\n') +
        '\nThe bar is not passed for this run (barPassed false). Two runs of one version have ' +
        'differed by about 2 points (PLAN.md), so a drop inside that noise does not fail the run ' +
        'yet: James decides when a drop becomes a hard fail.' + foot,
    });
  }
  const stepped = r.comparison.stepDrops ?? [];
  if (stepped.length) {
    drafts.push({
      slug: 'step-dropped',
      title: `Atlas: ${stepped.map((d) => d.step).join(', ')} dropped by more than ${MAX_DROP_POINTS} point since the last run`,
      body: `Deming's step audit, compared with run ${r.comparison.stepsComparedWith} (same kind of input):\n` +
        stepped.map((d) => `- ${d.step}: ${d.previous}% to ${d.now}%, down ${d.points} points`).join('\n') +
        '\nThe audit (audit.md in the run folder) names the top losses at that step.' + foot,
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
