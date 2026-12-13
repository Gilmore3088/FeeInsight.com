// Institution reconciliation reads stored quotes, not model condition prose or a reference key.
import { priceKey, type FeeRecord } from '../fees/record.ts';
import type { Family } from './prompt.ts';
import { dedupe, distinctPrintedLabels } from './identity.ts';
import { createHash } from 'node:crypto';

export const REPRINT_LESSON = {
  id: 'source-grounded-institution-reprints',
  instruction: 'A fee printed again is not an additional fee. Reconcile only matching source statements at the same price and unit; retain distinct printed services, tiers and conflicting or ambiguous account scopes.',
  evidence: '#1092; institution source-row reconciliation regressions',
  rule: 'matching-source-statement-v1',
} as const;
type Row = { family?: Family; record: FeeRecord };
export interface Duplicate { dropped: Row; kept: Row; via?: Row[]; rule: typeof REPRINT_LESSON.rule | 'document-read-identity-v1' }
/** Thin persisted references bind every removal to exact rows without duplicating the catalog. */
export function duplicateReceipt(d: Duplicate) {
  const ref = (r: Row) => ({ sourceDocumentId: r.record.sourceDocumentId,
    rowSha256: createHash('sha256').update(JSON.stringify(r)).digest('hex') });
  return { institutionId: d.dropped.record.institutionId, dropped: ref(d.dropped), kept: ref(d.kept),
    ...(d.via?.length ? { via: d.via.map(ref) } : {}), rule: d.rule };
}
const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// Dot leaders, whitespace and a final sentence stop do not change the printed statement.
const statement = (s: string) => s.toLowerCase().replace(/([.·…_])\1{2,}/g, ' ')
  .replace(/\s+/g, ' ').replace(/^[•●▪*\s]+|[.;:,\s]+$/g, '').trim();
const contains = (a: string, b: string) => a === b || a.startsWith(`${b} `) || a.endsWith(` ${b}`) || a.includes(` ${b} `);
const product = (r: Row) => words(r.record.product ?? '');
const breadth = (r: Row) => r.record.audience === 'both' ? 0 : r.record.audience === 'unknown' ? 2 : 1;
const covers = (kept: Row, copy: Row) => kept.record.audience === copy.record.audience
  || copy.record.audience === 'unknown' || kept.record.audience === 'both';
// These words alone restate a recorded unit. Other differing condition words are unresolved
// source context, not permission to assume economic equivalence (e.g. 180 vs 270 inactive days).
const UNIT_WORDS = new Set([
  'a', 'an', 'the', 'for', 'each', 'per', 'of', 'fee', 'fees', 'charge', 'charged', 'transaction', 'transactions',
]);
const conditionWords = (s: string) => words(s).split(' ').filter((w) => !UNIT_WORDS.has(w)).join(' ');

/** The same source statement may have a shorter quote on one read. A shared amount/name alone
 * is insufficient: different printed condition clauses remain separate. */
function sameStatement(a: Row, b: Row): boolean {
  const x = statement(a.record.quote), y = statement(b.record.quote);
  if (!x || !y || !(contains(x, y) || contains(y, x))) return false;
  if (words(a.record.feeName) !== words(b.record.feeName)) {
    // Two literal labels on one row (incoming/outgoing, box sizes) are still two fees.
    const wide = x.length >= y.length ? a.record : b.record;
    if (distinctPrintedLabels({ ...a.record, quote: wide.quote }, { ...b.record, quote: wide.quote })) return false;
    // Different names need the same complete printed row, not incidental overlapping context.
    if (x !== y) return false;
  }
  const ac = words(a.record.conditions ?? ''), bc = words(b.record.conditions ?? '');
  if (ac && bc && conditionWords(ac) !== conditionWords(bc)) return false;
  if (!ac !== !bc) {
    const condition = conditionWords(ac || bc);
    // A missing condition cannot erase an explicit trigger/waiver outside the common source row.
    if (condition && !contains(conditionWords(x.length >= y.length ? a.record.quote : b.record.quote), condition)) return false;
  }
  return true;
}

export function reconciliationReceipt(r: ReturnType<typeof reconcileReprints>) {
  return { lessons_applied: r.lessons_applied, lessons_checked: r.lessons_checked,
    duplicates: r.duplicates.map(duplicateReceipt) };
}

/** Publishing copies win, then document order. No record is edited or given inferred scope.
 * A missing product can join exactly one recorded product only with the same source statement;
 * two named products make that inference ambiguous. A short quote that fits two different long
 * clauses similarly stays separate. Pairwise agreement prevents either kind of wildcard bridge. */
export function reconcileReprints(items: Row[], publishing: ReadonlySet<number>) {
  const priority = (a: Row, b: Row) => Number(publishing.has(b.record.sourceDocumentId)) - Number(publishing.has(a.record.sourceDocumentId));
  const ordered = [...items].sort((a, b) => priority(a, b) || a.record.sourceDocumentId - b.record.sourceDocumentId);
  const duplicates: Duplicate[] = [], dropped = new Set<Row>(), documents = new Map<string, Row[]>();
  for (const row of ordered) {
    const key = `${row.record.institutionId}|${row.record.sourceDocumentId}`, prior = documents.get(key) ?? [];
    // Same-document identity is the existing reader's rule, never a cross-schedule inference.
    const kept = prior.find((p) => dedupe([p, row]).length === 1);
    if (kept) { dropped.add(row); duplicates.push({ dropped: row, kept, rule: 'document-read-identity-v1' }); }
    else documents.set(key, [...prior, row]);
  }
  const ranked = ordered.filter((r) => !dropped.has(r)).sort((a, b) => priority(a, b)
    || Number(!a.record.product) - Number(!b.record.product) || breadth(a) - breadth(b)
    || a.record.sourceDocumentId - b.record.sourceDocumentId);
  const buckets = new Map<string, Row[]>();
  for (const row of ranked) {
    const r = row.record;
    const key = [r.institutionId, row.family, priceKey(r), r.unit].join('|');
    buckets.set(key, [...(buckets.get(key) ?? []), row]);
  }
  for (const rows of buckets.values()) {
    const peers = new Map(rows.map((r) => [r, rows.filter((p) => sameStatement(r, p))]));
    const scopes = new Map(rows.map((r) => [r, new Set(peers.get(r)!.map(product).filter(Boolean))]));
    const fits = (a: Row, b: Row) => {
      if (a.record.sourceDocumentId === b.record.sourceDocumentId) return a === b;
      if (!peers.get(a)!.includes(b)) return false;
      const x = product(a), y = product(b);
      if (x && y && x !== y) return false;
      if (x !== y && (scopes.get(a)!.size !== 1 || scopes.get(b)!.size !== 1)) return false;
      // Never let a generic short row arbitrarily choose one of two distinct source clauses.
      return peers.get(a)!.every((p) => peers.get(b)!.includes(p)) && peers.get(b)!.every((p) => peers.get(a)!.includes(p));
    };
    const groups: Row[][] = [];
    for (const row of rows) {
      const group = groups.find((g) => covers(g[0], row) && g.every((p) => fits(row, p)));
      if (!group) groups.push([row]);
      else { group.push(row); dropped.add(row); duplicates.push({ dropped: row, kept: group[0], rule: REPRINT_LESSON.rule }); }
    }
  }
  const links = new Map(duplicates.map((d) => [d.dropped, d.kept]));
  const finalDuplicates = duplicates.map((d) => {
    let kept = d.kept; const via: Row[] = [];
    while (links.has(kept)) { via.push(kept); kept = links.get(kept)!; }
    return { ...d, kept, ...(via.length ? { via } : {}) };
  });
  return { records: ordered.filter((r) => !dropped.has(r)), duplicates: finalDuplicates,
    lessons_applied: duplicates.length ? [REPRINT_LESSON.id] : [], lessons_checked: [REPRINT_LESSON.id] };
}
