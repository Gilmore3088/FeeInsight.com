// The read layer: what the site will need from Hamilton's publish at cutover, as small typed
// functions over the published files. No network, no database: it reads out/hamilton (or any
// folder of the same shape). Dollar fees and rate fees are never pooled. A fee whose document is
// now more than FRESH_DAYS old is not served: loadLatest leaves it out and lists it as expired.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Audience, Unit } from '../fees/record.ts';
import { freshnessProblem, type PublishedFee, type PublishedRate } from './rule.ts';

/** latest.json: which version is current. */
export interface Latest {
  version: string;               // the run id
  path: string;                  // the version's folder, relative to the publish folder
  publishedAt: string;
  runStartedAt: string | null;   // a run that started earlier never replaces it
}

export interface Catalog {
  version: string;
  publishedAt: string;
  fees: PublishedFee[];
  rates: PublishedRate[];
  /** Rows of the version left out at read time, each with why (over FRESH_DAYS, or no date). */
  expired: { row: PublishedFee | PublishedRate; reason: string }[];
}

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

/** The latest pointer, or null when nothing has been published. */
export function readLatest(dir: string): Latest | null {
  const path = join(dir, 'latest.json');
  return existsSync(path) ? readJson<Latest>(path) : null;
}

/** One published version, by run id, exactly as written (no freshness applied). */
export function loadVersion(dir: string, version: string): Catalog {
  const at = join(dir, version);
  const dollar = readJson<{ version: string; publishedAt: string; fees: PublishedFee[] }>(join(at, 'catalog.json'));
  const rate = readJson<{ rates: PublishedRate[] }>(join(at, 'rate-catalog.json'));
  return { version: dollar.version, publishedAt: dollar.publishedAt, fees: dollar.fees, rates: rate.rates, expired: [] };
}

/** The catalog as it may be shown at `now`: rows whose document is over FRESH_DAYS old move to
 * `expired`, with the reason. */
export function freshAt(c: Catalog, now: Date): Catalog {
  const expired = [...c.expired];
  const keep = <T extends PublishedFee | PublishedRate>(rows: T[]) => rows.filter((row) => {
    const reason = freshnessProblem(row.fetchedAt, now);
    if (reason) expired.push({ row, reason });
    return !reason;
  });
  return { ...c, fees: keep(c.fees), rates: keep(c.rates), expired };
}

/** The latest published catalog as it may be shown now, or null when nothing has been published. */
export function loadLatest(dir: string, now: Date = new Date()): Catalog | null {
  const latest = readLatest(dir);
  return latest ? freshAt(loadVersion(dir, latest.path), now) : null;
}

export interface Fees { fees: PublishedFee[]; rates: PublishedRate[] }

/** Every published fee of one institution. */
export function byInstitution(c: Catalog, institutionId: number): Fees {
  return {
    fees: c.fees.filter((f) => f.institutionId === institutionId),
    rates: c.rates.filter((r) => r.institutionId === institutionId),
  };
}

/** Every published fee of one family (overdraft, nsf, monthly_maintenance, ...). */
export function byFamily(c: Catalog, family: string): Fees {
  return { fees: c.fees.filter((f) => f.family === family), rates: c.rates.filter((r) => r.family === family) };
}

/** Which fees a peer figure is taken over. Leave a field out to take every value. */
export interface PeerFilter { institutionIds?: number[]; audience?: Audience }

/** A median over one family, in one unit, for one audience: what it is, and how many fees and
 * institutions it is taken over, so a figure from three fees is never shown as if from three
 * hundred. `mix` counts the fees by audience, so a pooled figure says what it pools. */
export interface PeerMedian {
  family: string;
  unit: Unit;
  audience: Audience;
  median: number;
  fees: number;
  institutions: number;
  mix: Partial<Record<Audience, number>>;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

type PeerRow = { institutionId: number; unit: Unit; audience: Audience };

/** One median per unit and audience: a monthly fee is never pooled with a per-item fee, and a
 * consumer fee is never pooled with a business fee. */
function medians<T extends PeerRow>(family: string, rows: T[], value: (r: T) => number | null): PeerMedian[] {
  const groups = new Map<string, T[]>();
  for (const r of rows) {
    if (value(r) == null) continue;
    const k = `${r.unit}|${r.audience}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.values()].map((list) => {
    const mix: Partial<Record<Audience, number>> = {};
    for (const r of list) mix[r.audience] = (mix[r.audience] ?? 0) + 1;
    return {
      family, unit: list[0].unit, audience: list[0].audience, median: median(list.map((r) => value(r)!))!,
      fees: list.length, institutions: new Set(list.map((r) => r.institutionId)).size, mix,
    };
  }).sort((a, b) => b.fees - a.fees || a.unit.localeCompare(b.unit) || a.audience.localeCompare(b.audience));
}

function filtered<T extends PeerRow>(rows: T[], f: PeerFilter): T[] {
  const ids = f.institutionIds ? new Set(f.institutionIds) : null;
  return rows.filter((r) => (!ids || ids.has(r.institutionId)) && (!f.audience || r.audience === f.audience));
}

/** The peer medians of a family's dollar fees, one per unit and audience. Flat and free fees count
 * (free as $0); a range or a fee that varies has no one price, so it is left out. The median is
 * over fees, not institutions. */
export function peerMedian(c: Catalog, family: string, f: PeerFilter = {}): PeerMedian[] {
  const rows = filtered(byFamily(c, family).fees, f);
  return medians(family, rows, (r) => (r.priceKind === 'flat' || r.priceKind === 'free' ? r.amountUsd : null));
}

/** The peer medians of a family's rate fees, in percent. Never pooled with dollars. */
export function peerRateMedian(c: Catalog, family: string, f: PeerFilter = {}): PeerMedian[] {
  return medians(family, filtered(byFamily(c, family).rates, f), (r) => r.ratePct);
}
