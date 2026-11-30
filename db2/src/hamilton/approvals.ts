// James's approvals of refused removals: out/hamilton/approvals.json, a file a person edits by
// hand. No agent and no code here writes it; Hamilton only reads it. An entry names one run and
// the institutions whose removals James approved for that run, who approved and when. On the next
// attempt to publish that run, those institutions no longer refuse the version.
//
//   { "approvals": [
//     { "runId": "atlas-...", "institutionIds": [100, 200], "approvedBy": "James", "approvedAt": "2026-12-01" } ] }

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const APPROVALS = 'approvals.json';

export interface Approval { runId: string; institutionIds: number[]; approvedBy: string; approvedAt: string }

/** The approvals for one run, and every problem with the file. An entry with a problem approves
 * nothing; a file that cannot be read approves nothing. */
export function approvalsFor(outDir: string, runId: string): { approved: Approval[]; problems: string[] } {
  const path = join(outDir, APPROVALS);
  if (!existsSync(path)) return { approved: [], problems: [] };
  let file: { approvals?: unknown };
  try {
    file = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    return { approved: [], problems: [`${path} could not be read: ${(err as Error).message}`] };
  }
  if (!Array.isArray(file?.approvals)) return { approved: [], problems: [`${path} holds no "approvals" list`] };
  const approved: Approval[] = [];
  const problems: string[] = [];
  file.approvals.forEach((a: any, i: number) => {
    const ok = typeof a?.runId === 'string' && Array.isArray(a.institutionIds)
      && a.institutionIds.every((n: unknown) => Number.isInteger(n) && (n as number) > 0)
      && typeof a.approvedBy === 'string' && a.approvedBy.trim() !== ''
      && typeof a.approvedAt === 'string' && !Number.isNaN(Date.parse(a.approvedAt));
    if (!ok) {
      problems.push(`approval ${i + 1} in ${path} needs a runId, institutionIds (whole numbers), approvedBy and a date in approvedAt`);
    } else if (a.runId === runId) approved.push(a as Approval);
  });
  return { approved, problems };
}

/** Which institutions' removals are approved for this run. */
export function approvedInstitutions(approved: Approval[]): Set<number> {
  return new Set(approved.flatMap((a) => a.institutionIds));
}
