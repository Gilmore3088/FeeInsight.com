// Institution reconciliation reads stored quotes, not model condition prose or a reference key.
import { priceKey, type FeeRecord } from '../fees/record.ts';
import type { Family } from './prompt.ts';
import { dedupe, distinctPrintedLabels } from './identity.ts';
import { createHash } from 'node:crypto';
import { accountFeeKey, sameAudience } from '../fees/twins.ts';
import { figuresIn } from '../fees/quote-check.ts';
import type { StandardSource } from '../rosetta/convert.ts';
import { ACCOUNT_FEE_FAMILIES } from '../fees/families.ts';
export type SourceIndex = ReadonlyMap<number, StandardSource>;

export const REPRINT_LESSON = {
  id: 'source-grounded-institution-reprints',
  instruction: 'A fee printed again is not an additional fee. Reconcile matching source statements at the same price and unit; a missing account needs positive source ownership evidence, never merely one observed named peer. Retain distinct printed services, tiers and conflicting or ambiguous account scopes.',
  evidence: '#1092; institution source-row reconciliation regressions',
  rule: 'matching-source-statement-v3',
} as const;
type Row = { family?: Family; record: FeeRecord };
export interface Duplicate { dropped: Row; kept: Row; via?: Row[]; rule: typeof REPRINT_LESSON.rule | 'document-read-identity-v1' }
export const ROW_HASH_ALGORITHM = 'sorted-row-json-sha256-v1';
/** SHA256 of JSON {family,record}, with object keys recursively sorted, undefined fields omitted
 * as in persisted JSON; array order is unchanged. Wrapper and record property order do not matter. */
export function feeRowHash(row: Row): string {
  const stable = (v: any): any => Array.isArray(v) ? v.map(stable) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])])) : v;
  return createHash('sha256').update(JSON.stringify(stable({ family: row.family, record: row.record }))).digest('hex');
}
/** Thin persisted references bind every removal to exact rows without duplicating the catalog. */
export function duplicateReceipt(d: Duplicate) {
  const ref = (r: Row) => ({ sourceDocumentId: r.record.sourceDocumentId,
    rowSha256: feeRowHash(r) });
  return { institutionId: d.dropped.record.institutionId, dropped: ref(d.dropped), kept: ref(d.kept),
    ...(d.via?.length ? { via: d.via.map(ref) } : {}), rule: d.rule, hashAlgorithm: ROW_HASH_ALGORITHM };
}
const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// Dot leaders, whitespace and a final sentence stop do not change the printed statement.
const statement = (s: string) => s.toLowerCase().replace(/([.·…_])\1{2,}/g, ' ')
  .replace(/\s+/g, ' ').replace(/^[•●▪*\s]+|[.;:,\s]+$/g, '').trim();
const contains = (a: string, b: string) => a === b || a.startsWith(`${b} `) || a.endsWith(` ${b}`) || a.includes(` ${b} `);
const product = (r: Row) => words(r.record.product ?? '');
const breadth = (r: Row) => r.record.audience === 'both' ? 0 : r.record.audience === 'unknown' ? 2 : 1;
const covers = (kept: Row, copy: Row, context: (a: Row, b: Row) => boolean) => kept.record.audience === 'both'
  || ((kept.record.audience === 'unknown' || copy.record.audience === 'unknown') ? context(kept, copy)
    : kept.record.audience === copy.record.audience);
// These words alone restate a recorded unit. Other differing condition words are unresolved
// source context, not permission to assume economic equivalence (e.g. 180 vs 270 inactive days).
const UNIT_WORDS = new Set([
  'a', 'an', 'the', 'for', 'each', 'per', 'of', 'fee', 'fees', 'charge', 'charged', 'transaction', 'transactions',
]);
const conditionWords = (s: string) => words(s).split(' ').filter((w) => !UNIT_WORDS.has(w)).join(' ');
// A deliberately narrow, source-written account term: one minimum daily balance waives the
// monthly fee. No average balance, alternative waiver, age, transaction count or unknown basis.
const BALANCE_WORDS = new Set(['min', 'minimum', 'daily', 'balance', 'to', 'waive', 'avoid', 'service', 'charge', 'monthly', 'fee']);
function dailyBalanceWaiver(r: FeeRecord): number | null {
  const text = r.conditions ?? '', amounts = figuresIn(text).money;
  const tokens = words(text.replace(/\$\s*\d[\d,.]*/g, '')).split(' ');
  return amounts.length === 1 && tokens.every((t) => BALANCE_WORDS.has(t)) && tokens.includes('daily')
    && tokens.includes('balance') && tokens.some((t) => t === 'min' || t === 'minimum')
    && tokens.some((t) => t === 'waive' || t === 'avoid') ? amounts[0] : null;
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A matching named heading and its own column must print the claimed waiver beside this row.
 * A nearby account's balance, unsupported model conditions or a missing basis cannot prove it. */
function waiverWitness(row: Row, amount: number, sources: SourceIndex): boolean {
  const r = row.record, heading = new RegExp(`(^|\\s{2,})(${escape(r.product ?? '')})\\s*:?(?=\\s{2,}|$)`, 'i');
  for (const page of sources.get(r.sourceDocumentId)?.pages ?? []) {
    if (r.page != null && page.page !== r.page) continue;
    const lines = page.text.split('\n'); let offset = 0;
    for (let n = 0; n < lines.length; offset += lines[n++].length + 1) {
      const quoteColumn = lines[n].indexOf(r.quote.split('\n')[0]);
      if (quoteColumn < 0 || !page.text.startsWith(r.quote, offset + quoteColumn)) continue;
      for (let h = n; h >= Math.max(0, n - 6); h--) {
        const match = heading.exec(lines[h]); if (!match) continue;
        const column = match.index + match[1].length;
        if (Math.abs(quoteColumn - column) > 2) continue;
        const tail = lines[h].slice(column + match[2].length), next = /\s{2,}(?=\S)/.exec(tail);
        const end = next ? column + match[2].length + next.index + next[0].length : column + 115;
        const cells = lines.slice(h, n + 3).map((l) => {
          const cell = l.slice(column, end); if (cell.search(/\S/) > 2) return '';
          const neighbor = /\s{2,}(?=[\p{L}])/u.exec(cell);
          return neighbor ? cell.slice(0, neighbor.index) : cell;
        });
        const boundary = cells.findIndex((c, i) => i > 0 && /^[\p{L}][\p{L} &/'-]{1,65}:?$/u.test(c.trim())
          && !/\b(minimum|min|balance|waive|avoid|charge|fee|initial|includes?|interest|no|not|does|earn|to)\b/i.test(c));
        if (boundary >= 0 && boundary <= n - h) continue;
        const span = (boundary < 0 ? cells : cells.slice(0, boundary)).join(' ');
        const values = new Set<number>();
        for (const pattern of [/(?:minimum|min\.?)\s+daily\s+balance\s+to\s+waive(?:\s+(?:service|monthly|maintenance|charge|fee)){0,5}\s*\$\s*([\d,]+(?:\.\d{2})?)/gi,
          /\$\s*([\d,]+(?:\.\d{2})?)\s+(?:minimum|min\.?)\s+daily\s+balance\s+to\b[^$]{0,100}?\bavoid\b/gi]) {
          for (const m of span.matchAll(pattern)) values.add(Number(m[1].replace(/,/g, '')));
        }
        if (values.size === 1 && values.has(amount)) return true;
        break;
      }
    }
  }
  return false;
}
function sameAccountTerms(a: Row, b: Row, sources: SourceIndex): boolean {
  const key = accountFeeKey(a.family, a.record), term = dailyBalanceWaiver(a.record);
  return key != null && key === accountFeeKey(b.family, b.record) && sameAudience(a.record, b.record)
    && term != null && term === dailyBalanceWaiver(b.record)
    && waiverWitness(a, term, sources) && waiverWitness(b, term, sources);
}

/** Positive ownership in the source with the missing product: its named page title, a nearby
 * aligned section heading or an account-named fee row. A mention in navigation/other sections
 * is not evidence that this row belongs to that account. */
function productWitness(row: Row, name: string, sources: SourceIndex): boolean {
  const r = row.record, named = words(name), title = new RegExp(`(?:^| )${escape(named)}$`);
  for (const page of sources.get(r.sourceDocumentId)?.pages ?? []) {
    if (r.page != null && r.page !== page.page) continue;
    const at = page.text.indexOf(r.quote); if (at < 0) continue;
    const accountNamed = (row.family && ACCOUNT_FEE_FAMILIES.includes(row.family)) || /\b(checking|savings|money market|ira)\b/.test(named);
    if (accountNamed && words(r.quote).startsWith(`${named} `)) return true;
    const lines = page.text.split('\n'), n = page.text.slice(0, at).split('\n').length - 1;
    if (lines.filter((l) => l.trim()).slice(0, 1).some((l) => {
      const text = words(l);
      return title.test(text) && text.split(' ').length <= named.split(' ').length + 3
        && !/\b(no|not|without|unavailable|except|compare|versus|excluding)\b/.test(text);
    })) return true;
    if (!accountNamed) continue; // an ancillary-service section alone does not identify its accounts
    const column = at - page.text.lastIndexOf('\n', at - 1) - 1;
    const heading = new RegExp(`(^|\\s{2,})${escape(name)}(?:\\s+(?:schedule|fees))?\\s*:?(?=\\s{2,}|$)`, 'i');
    for (let h = n - 1; h >= Math.max(0, n - 6); h--) {
      const text = lines[h], match = heading.exec(text);
      if (match && Math.abs(column - match.index - match[1].length) <= 2) return true;
      const cell = text.slice(Math.max(0, column)).trim();
      if (/^[\p{L}][\p{L} &/'-]{1,65}:?$/u.test(cell)
        && !/\b(minimum|balance|charge|fee|initial|includes?|interest|no|not|to)\b/i.test(cell)) break;
    }
  }
  return false;
}

/** The same source statement may have a shorter quote on one read. A shared amount/name alone
 * is insufficient: different printed condition clauses remain separate. */
function sameStatement(a: Row, b: Row, sameContext: (a: Row, b: Row) => boolean, sources: SourceIndex): boolean {
  const x = statement(a.record.quote), y = statement(b.record.quote);
  if (!x || !y) return false;
  if (!(contains(x, y) || contains(y, x))) return sameAccountTerms(a, b, sources);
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
    if (condition && !contains(conditionWords(x.length >= y.length ? a.record.quote : b.record.quote), condition) && !sameContext(a, b)) return false;
  }
  return true;
}

export function reconciliationReceipt(r: ReturnType<typeof reconcileReprints>) {
  return { lessons_applied: r.lessons_applied, lessons_checked: r.lessons_checked,
    duplicates: r.duplicates.map(duplicateReceipt) };
}

/** Publishing copies win, then document order. No record is edited or given inferred scope.
 * A missing product needs positive ownership evidence as well as one compatible recorded product;
 * two named products make that inference ambiguous. A short quote that fits two different long
 * clauses similarly stays separate. Pairwise agreement prevents either kind of wildcard bridge. */
export function reconcileReprints(items: Row[], publishing: ReadonlySet<number>, sources: SourceIndex = new Map()) {
  const texts = new Map<number, string>(), pages = new Map<number, string[]>(), occurrences = new Map<string, number>();
  const textOf = (r: Row) => {
    const id = r.record.sourceDocumentId, source = sources.get(id);
    if (!source) return null;
    if (!texts.has(id)) { pages.set(id, source.pages.map((p) => statement(p.text))); texts.set(id, JSON.stringify(pages.get(id))); }
    return texts.get(id)!;
  };
  const unique = (r: Row) => {
    const key = `${r.record.sourceDocumentId}|${r.record.quote}`;
    if (!occurrences.has(key)) {
      const quote = statement(r.record.quote); textOf(r);
      let count = 0;
      for (const text of pages.get(r.record.sourceDocumentId) ?? []) {
        let at = -1;
        while (quote && (at = text.indexOf(quote, at + 1)) >= 0 && count < 2) count++;
      }
      occurrences.set(key, count);
    }
    return occurrences.get(key) === 1;
  };
  // Exact whole source context, with one possible row location: a condition cannot migrate from
  // a nearby service, another account section or a differently qualified edition of the source.
  const sameContext = (a: Row, b: Row) => textOf(a) != null && textOf(a) === textOf(b) && unique(a) && unique(b);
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
    const peers = new Map(rows.map((r) => [r, rows.filter((p) => sameStatement(r, p, sameContext, sources))]));
    const scopes = new Map(rows.map((r) => [r, new Set(peers.get(r)!.map(product).filter(Boolean))]));
    const fits = (a: Row, b: Row) => {
      if (a.record.sourceDocumentId === b.record.sourceDocumentId) return a === b;
      if (!peers.get(a)!.includes(b)) return false;
      const x = product(a), y = product(b);
      if (x && y && x !== y) return false;
      if (x !== y && (scopes.get(a)!.size !== 1 || scopes.get(b)!.size !== 1)) return false;
      if (x !== y && !sameContext(a, b)) {
        const name = (x ? a : b).record.product!;
        if (!unique(a) || !unique(b) || !productWitness(a, name, sources) || !productWitness(b, name, sources)) return false;
      }
      if (!x && !y && a.family && ACCOUNT_FEE_FAMILIES.includes(a.family) && !sameContext(a, b)) return false;
      // Never let a generic short row arbitrarily choose one of two distinct source clauses.
      const compatible = (r: Row, scope: string) => peers.get(r)!.filter((p) => !scope || !product(p) || product(p) === scope);
      const ap = compatible(a, x), bp = compatible(b, y);
      return ap.every((p) => bp.includes(p)) && bp.every((p) => ap.includes(p));
    };
    const groups: Row[][] = [];
    for (const row of rows) {
      const group = groups.find((g) => covers(g[0], row, sameContext) && g.every((p) => fits(row, p)));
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
