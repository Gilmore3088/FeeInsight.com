// A run that covers only some institutions must not take the others' fees off the site: that
// would be the later retraction PLAN.md rules out. So the previous version's rows for every
// institution this run did not cover are carried into the new version, each keeping the run id
// it was published from. For the institutions the run did cover, fees that disappear are listed
// as removed, and a version that would remove too many of one institution's fees is refused and
// listed for James. A row whose document is now over the 90 days is expired, not removed: it is
// neither carried nor counted toward a refusal. Plain code, no model.

import type { Diff, DiffEntry } from './diff.ts';
import type { Catalog } from './read.ts';
import type { DocumentInfo, PublishedFee, PublishedRate } from './rule.ts';

/** A covered institution may lose at most this share of its published fees in one version. More
 * than that (or every fee it had) refuses the whole version until James looks. */
export const MAX_REMOVED_SHARE = 0.1;

/** The institutions this run read documents of (casebook excerpts are not an institution's). */
export function coveredInstitutions(documents: Record<string, DocumentInfo>): Set<number> {
  return new Set(Object.values(documents).filter((d) => d.origin !== 'casebook').map((d) => d.institutionId));
}

export interface Carried {
  fees: PublishedFee[];
  rates: PublishedRate[];
  carried: number;               // rows taken from the previous version
}

/** This run's rows, plus the previous version's rows for institutions it did not cover. Give the
 * previous version as it may be shown now (`freshAt` in read.ts), so expired rows are not carried. */
export function carryForward(
  previous: Catalog | null, own: { fees: PublishedFee[]; rates: PublishedRate[] }, covered: Set<number>,
): Carried {
  const out: Carried = { fees: [...own.fees], rates: [...own.rates], carried: 0 };
  if (!previous) return out;
  const take = <T extends { institutionId: number }>(rows: T[], into: T[]) => {
    for (const r of rows) {
      if (covered.has(r.institutionId)) continue;
      into.push(r);
      out.carried++;
    }
  };
  take(previous.fees, out.fees);
  take(previous.rates, out.rates);
  return out;
}

/** One covered institution that would lose too many fees. */
export interface MassRemoval {
  institutionId: number;
  before: number;                // its rows in the previous version still within the 90 days
  after: number;                 // its rows in the new version
  removed: DiffEntry[];
}

/** Every covered institution whose removals pass MAX_REMOVED_SHARE or that would lose every fee.
 * `previous` is the previous version as it may be shown now, so expired rows never count. */
export function massRemovals(previous: Catalog | null, diff: Diff, next: Carried, covered: Set<number>): MassRemoval[] {
  if (!previous) return [];
  const count = (rows: { institutionId: number }[]) => {
    const m = new Map<number, number>();
    for (const r of rows) m.set(r.institutionId, (m.get(r.institutionId) ?? 0) + 1);
    return m;
  };
  const before = count([...previous.fees, ...previous.rates]);
  const after = count([...next.fees, ...next.rates]);
  const out: MassRemoval[] = [];
  for (const [id, n] of before) {
    if (!covered.has(id)) continue;
    const removed = diff.removed.filter((e) => e.institutionId === id);
    const left = after.get(id) ?? 0;
    if (left === 0 || removed.length / n > MAX_REMOVED_SHARE) {
      out.push({ institutionId: id, before: n, after: left, removed });
    }
  }
  return out;
}
