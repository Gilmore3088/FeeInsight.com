// James's approvals of refused removals: out/hamilton/approvals.json, a file a person edits by
// hand. No agent and no code here writes it; Hamilton only reads it. An entry names one run and,
// for each institution James approved, the removalsHash printed for it in the refusal file
// (out/hamilton/refused/<run id>.json). The hash pins the approval to the removals James saw: if
// the removals are different on the next attempt, the approval does not apply.
//
//   { "approvals": [
//     { "runId": "atlas-...", "approvedBy": "James", "approvedAt": "2026-12-01",
//       "institutions": [ { "institutionId": 100, "removalsHash": "<from the refusal file>" } ] } ] }

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DiffEntry } from './diff.ts';
import type { MassRemoval } from './carry.ts';
import { ocrKey } from './rule.ts';
import { PRICE_KINDS } from '../fees/record.ts';

export const APPROVALS = 'approvals.json';

export interface Approval {
  runId: string;
  institutions: { institutionId: number; removalsHash: string }[];
  approvedBy: string;
  approvedAt: string;
}

/** A fingerprint of one institution's removals: the same removals give the same hash, in any order. */
export function removalsHash(removed: DiffEntry[]): string {
  const lines = removed.map((e) => JSON.stringify([e.kind, e.institutionId, e.family, e.feeName,
    e.product, e.conditions, e.audience, e.unit, e.price])).sort();
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

const goodInstitution = (x: any) => Number.isInteger(x?.institutionId) && x.institutionId > 0
  && typeof x.removalsHash === 'string' && /^[0-9a-f]{64}$/.test(x.removalsHash);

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
    const ok = typeof a?.runId === 'string' && Array.isArray(a.institutions) && a.institutions.length > 0
      && a.institutions.every(goodInstitution)
      && typeof a.approvedBy === 'string' && a.approvedBy.trim() !== ''
      && typeof a.approvedAt === 'string' && !Number.isNaN(Date.parse(a.approvedAt));
    if (!ok) {
      problems.push(`approval ${i + 1} in ${path} needs a runId, institutions (each an institutionId and `
        + 'the removalsHash from the refusal file), approvedBy and a date in approvedAt');
    } else if (a.runId === runId) approved.push(a as Approval);
  });
  return { approved, problems };
}

/** One institution over the limit, with the approval that covers it, or why none does. */
export function approvalOf(m: MassRemoval, approved: Approval[]): { approval: Approval } | { problem: string | null } {
  const hash = removalsHash(m.removed);
  const named = approved.filter((a) => a.institutions.some((x) => x.institutionId === m.institutionId));
  const match = named.find((a) => a.institutions.some((x) => x.institutionId === m.institutionId && x.removalsHash === hash));
  if (match) return { approval: match };
  return {
    problem: named.length
      ? `the approval for institution ${m.institutionId} was for other removals than these (hash ${hash})`
      : null,
  };
}

// A person's confirmations of fees quoted from scanned pages: out/hamilton/ocr-confirmations.json,
// edited by hand after checking each price against the page image. No code writes it. An entry
// names the fee's document, page, exact quote and the price confirmed (priceKind and the amounts
// the fee carries; a missing amount is null); a fee held as ocr_unconfirmed is published only
// when an entry matches it, price included.
//
//   { "confirmations": [ { "sourceDocumentId": 1000000000001, "page": 3,
//       "quote": "Stop payment order $30.00", "priceKind": "flat", "amountUsd": 30,
//       "confirmedBy": "James", "confirmedAt": "2026-12-01" } ] }
export const OCR_CONFIRMATIONS = 'ocr-confirmations.json';

/** The confirmed fees, as ocrKey strings, and every problem with the file. An entry with a
 * problem confirms nothing; a file that cannot be read confirms nothing. */
export function ocrConfirmationsFor(outDir: string): { confirmed: Set<string>; problems: string[] } {
  const path = join(outDir, OCR_CONFIRMATIONS);
  const confirmed = new Set<string>();
  if (!existsSync(path)) return { confirmed, problems: [] };
  let file: { confirmations?: unknown };
  try {
    file = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    return { confirmed, problems: [`${path} could not be read: ${(err as Error).message}`] };
  }
  if (!Array.isArray(file?.confirmations)) return { confirmed, problems: [`${path} holds no "confirmations" list`] };
  const problems: string[] = [];
  const amount = (x: unknown) => x === undefined || x === null || (typeof x === 'number' && Number.isFinite(x));
  const AMOUNTS = ['amountUsd', 'amountMaxUsd', 'ratePct', 'rateMinUsd', 'rateMaxUsd'] as const;
  file.confirmations.forEach((c: any, i: number) => {
    const ok = Number.isInteger(c?.sourceDocumentId) && (c.page === null || Number.isInteger(c.page))
      && typeof c.quote === 'string' && c.quote.trim() !== ''
      && PRICE_KINDS.includes(c.priceKind) && AMOUNTS.every((k) => amount(c[k]))
      && typeof c.confirmedBy === 'string' && c.confirmedBy.trim() !== ''
      && typeof c.confirmedAt === 'string' && !Number.isNaN(Date.parse(c.confirmedAt));
    if (ok) confirmed.add(ocrKey({ ...c, ...Object.fromEntries(AMOUNTS.map((k) => [k, c[k] ?? null])) }));
    else problems.push(`confirmation ${i + 1} in ${path} needs a sourceDocumentId, page, quote, priceKind, `
      + 'amounts as numbers or null, confirmedBy and a date in confirmedAt');
  });
  return { confirmed, problems };
}
