// Deming's step audit, written out: `audit.json` (every line and every extra) and `audit.md` (one
// table per step: in, passed, lost, the top reasons with counts and three examples each). Plain code.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Audit } from './audit.ts';
import type { Step } from './trace.ts';
import type { BySource } from '../deming/by-source.ts';

const NAMES: Record<Step, string> = {
  scope: 'Scope (the key line is outside what DB2 reads)', key: 'Key (the key line itself is wrong)', magellan: 'Magellan (a document that prints the line)',
  rosetta: 'Rosetta (the line in the text Knox may quote)', knox_excerpt: 'Knox, excerpt (the line shown to Knox)',
  knox_read: 'Knox, read (a fee reported on the line, kept by the quote check, family, unit and price right)',
  darwin: 'Darwin (the fee kept)', deming: 'Deming (the fee paired with the key line)',
};
const TOP_REASONS = 8;
/** "147 lines from 6 institutions". */
const lines = (r: { count: number; institutions: number }, what = 'lines') =>
  `${r.count} ${what} from ${r.institutions} institution${r.institutions === 1 ? '' : 's'}`;
const cell = (s: string) => s.replace(/\|/g, '/').replace(/\n/g, ' ');

const share = (x: number | null) => (x == null ? 'no data' : `${(100 * x).toFixed(1)}%`);

/** Precision split by source document: measurement only, never a gate. */
export function bySourceTable(b: BySource): string[] {
  const out = ['## Precision by source document (measurement only, not a gate)', '',
    'Fees from the key\'s own document for their institution, and fees from other documents, each scored alone against the whole key. '
      + `URL: the file's address is the key's source address (${b.institutionsWithOwnUrl} institutions). `
      + `Content: a URL match, or the file prints at least half the institution's key quotes (${b.institutionsWithOwnContent} institutions).`, '',
    '| Reading | Documents | Docs | Fees | Precision | Recall | Matched | Wrong price | Extra |', '|---|---|---|---|---|---|---|---|---|'];
  for (const reading of ['url', 'content'] as const) {
    for (const side of ['own', 'other'] as const) {
      const p = b[reading][side];
      out.push(`| ${reading} | ${side === 'own' ? 'key\'s own' : 'other'} | ${p.documents} | ${p.fees} | ${share(p.precision)} | ${share(p.recall)} | ${p.matched} | ${p.wrongPrice} | ${p.extra} |`);
    }
  }
  return [...out, ''];
}

export function auditMarkdown(a: Audit, runId: string): string {
  const out: string[] = [`# Step audit: ${runId}`, ''];
  const c = a.counts;
  out.push(`Key lines ${c.keyLines}: scored ${c.scored} (matched ${c.matched}, lost ${c.lost}), not scored ${c.unscored} (price varies). Extras ${c.extras}.`, '');
  out.push('| Step number | Value |', '|---|---|');
  for (const [k, v] of Object.entries(a.headline)) out.push(`| ${k} | ${v == null ? 'no data' : k.endsWith('Pct') ? `${v}%` : v} |`);
  out.push('', ...a.notes.map((n) => `- ${n}`), '');
  out.push(...bySourceTable(a.bySource));
  out.push('## The funnel', '', '| Step | In | Passed | Lost |', '|---|---|---|---|');
  for (const s of a.steps) out.push(`| ${s.step} | ${s.in} | ${s.passed} | ${s.lost} |`);
  for (const s of a.steps) {
    out.push('', `## ${NAMES[s.step]}`, '', `In ${s.in}, passed ${s.passed}, lost ${s.lost}.`);
    if (!s.reasons.length) continue;
    out.push('', '| Reason | Lines | Examples |', '|---|---|---|');
    for (const r of s.reasons.slice(0, TOP_REASONS)) out.push(`| ${cell(r.reason)} | ${lines(r)} | ${r.examples.map(cell).join('<br>')} |`);
    const rest = s.reasons.slice(TOP_REASONS).reduce((n, r) => n + r.count, 0);
    if (rest) out.push(`| other reasons | ${rest} | in audit.json |`);
  }
  out.push('', '## Extras: reader fees with no key line', '', '| Came from | Could stop it | Reason | Fees | Examples |', '|---|---|---|---|---|');
  for (const e of a.extraReasons) {
    out.push(`| ${e.step} | ${e.couldStop.join(', ') || 'none'} | ${cell(e.reason)} | ${lines(e, 'fees')} | ${e.examples.map(cell).join('<br>')} |`);
  }
  return `${out.join('\n')}\n`;
}

/** Writes audit.json and audit.md into the run folder; returns their paths. */
export function writeAudit(dir: string, runId: string, a: Audit): { json: string; md: string } {
  const json = join(dir, 'audit.json'), md = join(dir, 'audit.md');
  writeFileSync(json, JSON.stringify({ runId, ...a }, null, 1));
  writeFileSync(md, auditMarkdown(a, runId));
  return { json, md };
}
