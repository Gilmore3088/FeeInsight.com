// What would change on the site between two published versions: fees added, fees removed, and
// fees whose price changed. Plain code. A fee is the same fee from one version to the next when
// its institution, family, name, product, conditions, audience and unit match (dollar and rate
// fees are kept apart); its price is what can change.

import type { PublishedFee, PublishedRate } from './rule.ts';

type Row = PublishedFee | PublishedRate;

export interface DiffEntry {
  kind: 'fee' | 'rate';
  institutionId: number;
  family: string;
  feeName: string;
  product: string | null;
  conditions: string | null;
  audience: string;
  unit: string;
  price: string;
}
export interface PriceChange extends Omit<DiffEntry, 'price'> { before: string; after: string }

export interface Diff {
  previousVersion: string | null;
  added: DiffEntry[];
  removed: DiffEntry[];
  /** Rows of the previous version whose document is now over the 90 days: they go because they
   * are old, not because a run took them down, so they are never counted as removed. */
  expired: DiffEntry[];
  priceChanged: PriceChange[];
  unchanged: number;
}

const plain = (s: string | null) => (s ?? '').toLowerCase().replace(/[^a-z0-9%$.]+/g, ' ').trim();
const money = (n: number | null) => (n == null ? '?' : `$${n.toFixed(2)}`);

/** The price as a person reads it: "$35.00", "$5.00 to $25.00", "free", "varies", "1.5%". */
export function priceText(r: Row): string {
  if (r.priceKind === 'rate') return `${(r as PublishedRate).ratePct}%`;
  const f = r as PublishedFee;
  if (f.priceKind === 'free') return 'free';
  if (f.priceKind === 'varies') return 'varies';
  if (f.priceKind === 'range') return `${money(f.amountUsd)} to ${money(f.amountMaxUsd)}`;
  return money(f.amountUsd);
}

/** Price order by number ($9 before $10): the percent for a rate, else the amount, then the
 * highest amount; a fee with no amount (varies) comes first. */
function comparePrice(a: Row, b: Row): number {
  const nums = (r: Row) => (r.priceKind === 'rate'
    ? [(r as PublishedRate).ratePct, 0]
    : [(r as PublishedFee).amountUsd ?? -1, (r as PublishedFee).amountMaxUsd ?? -1]);
  const [a1, a2] = nums(a), [b1, b2] = nums(b);
  return a1 - b1 || a2 - b2;
}

function identity(kind: string, r: Row): string {
  return [kind, r.institutionId, r.family, plain(r.feeName), plain(r.product), plain(r.conditions),
    r.audience, r.unit].join('|');
}

/** Rows keyed by identity; rows that share one identity are told apart by their place in price
 * order, so the same pair of prices in both versions shows no change. */
function keyed(fees: PublishedFee[], rates: PublishedRate[]): Map<string, { kind: 'fee' | 'rate'; row: Row }> {
  const groups = new Map<string, { kind: 'fee' | 'rate'; row: Row }[]>();
  const add = (kind: 'fee' | 'rate', row: Row) => {
    const id = identity(kind, row);
    groups.set(id, [...(groups.get(id) ?? []), { kind, row }]);
  };
  fees.forEach((r) => add('fee', r));
  rates.forEach((r) => add('rate', r));
  const out = new Map<string, { kind: 'fee' | 'rate'; row: Row }>();
  for (const [id, list] of groups) {
    list.sort((a, b) => comparePrice(a.row, b.row));
    list.forEach((x, i) => out.set(`${id}#${i}`, x));
  }
  return out;
}

function entry(kind: 'fee' | 'rate', r: Row): DiffEntry {
  return {
    kind, institutionId: r.institutionId, family: r.family, feeName: r.feeName, product: r.product,
    conditions: r.conditions,
    audience: r.audience, unit: r.unit, price: priceText(r),
  };
}

const byPlace = (a: DiffEntry, b: DiffEntry) =>
  a.institutionId - b.institutionId || a.family.localeCompare(b.family) || a.feeName.localeCompare(b.feeName);

export function diffCatalogs(
  previous: {
    version: string; fees: PublishedFee[]; rates: PublishedRate[]; expired?: { row: Row }[];
  } | null,
  next: { fees: PublishedFee[]; rates: PublishedRate[] },
): Diff {
  const before = keyed(previous?.fees ?? [], previous?.rates ?? []);
  const after = keyed(next.fees, next.rates);
  const diff: Diff = {
    previousVersion: previous?.version ?? null, added: [], removed: [], priceChanged: [], unchanged: 0,
    expired: (previous?.expired ?? []).map(({ row }) => entry(row.priceKind === 'rate' ? 'rate' : 'fee', row)),
  };
  for (const [id, a] of after) {
    const b = before.get(id);
    if (!b) diff.added.push(entry(a.kind, a.row));
    else if (priceText(b.row) !== priceText(a.row)) {
      const { price: _p, ...rest } = entry(a.kind, a.row);
      diff.priceChanged.push({ ...rest, before: priceText(b.row), after: priceText(a.row) });
    } else diff.unchanged++;
  }
  for (const [id, b] of before) if (!after.has(id)) diff.removed.push(entry(b.kind, b.row));
  diff.added.sort(byPlace);
  diff.removed.sort(byPlace);
  diff.expired.sort(byPlace);
  diff.priceChanged.sort((a, b) => byPlace({ ...a, price: '' }, { ...b, price: '' }));
  return diff;
}
