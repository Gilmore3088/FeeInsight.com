import { sql } from "./connection";
import { branchCitySpellings, hqPlacesInBranchCounties } from "./city-spellings";
import { institutionValue, statsRowFilter } from "./fee-stats";
import { statisticsRows } from "@/lib/fee-institution-value";
import { productExceptionSql } from "@/lib/fee-product";
import { FEE_LINE_RULES } from "@/lib/custom-report/rules";
import { checkFeeAgainstSource, type SourceCheckFailure } from "@/lib/custom-report/source-check";
import { nameIsFragment } from "@/lib/agents/knox/cutoff-shape";
import { institutionDisplayName } from "@/lib/institution-display-name";
import { quoteNamesOtherFee, quoteNamesOwnFee, quoteStatesFigure } from "@/lib/custom-report/evidence";
import { catalogExcerpt } from "./account-lineup";
import { sodCertNumber, sodCountyCodes } from "./sod-keys";

/**
 * Live data for an automatic Competitive Fee Position Report: the institution, its local
 * market (FDIC Summary of Deposits counties) and every competitor in that market, with one
 * representative published amount per headline fee line.
 *
 * Market: the 3 counties holding most of the institution's deposits; for institutions
 * outside the SOD (credit unions), the counties of SOD branches in its headquarters city.
 * Competitors: every institution with a branch in those counties, plus institutions
 * headquartered in a city that has an SOD branch there (so local credit unions count).
 * Fees: a published row counts only when the institution's own stored source text states it
 * (src/lib/custom-report/source-check.ts); rows that fail are dropped and counted. So are rows
 * that fail the whole record before any text is read (reportRowProblem): a fee waiting on its
 * takedown second look, a business price, or a name that is a sentence fragment rather than a
 * fee's name. The public sample names a real bank and its competitors, so every figure on it
 * has to be right as a whole record, not just its amount.
 */

export const MAX_MARKET_COUNTIES = 3;

/** Why a published row was left out of a report: the source check, or a whole-record problem. */
export type ReportDropReason =
  | SourceCheckFailure
  | "takedown_pending"
  | "business_price"
  | "name_fragment"
  | "not_checking";

/**
 * The monthly maintenance line compares consumer checking. Its rule keeps savings out by fee name,
 * but a savings or money market fee is often named just "Monthly fee", so the schedule line
 * that states the fee decides as well.
 */
const NOT_CHECKING_LINE = /\b(savings?|money market|certificates?|share accounts?|cds?|ira)\b/i;

export function maintenanceLineIsNotChecking(line: string, sourceLine: string): boolean {
  return line === "monthly_maintenance" && NOT_CHECKING_LINE.test(sourceLine);
}

/** "Business" as a customer type, not "business day". */
export const BUSINESS_PRICE = /\b(business|commercial)\b(?!\s+days?\b)/i;

/**
 * A whole-record problem that keeps a published row out of a report whatever its source text
 * says: a pending takedown (pipeline_feedback takedown_pending), a business price in a consumer
 * comparison, or a fee_name that is a cut sentence (Darwin's nameIsFragment).
 */
export function reportRowProblem(row: { fee_name: string; takedown_pending?: boolean | null }): ReportDropReason | null {
  if (row.takedown_pending) return "takedown_pending";
  if (BUSINESS_PRICE.test(row.fee_name)) return "business_price";
  if (nameIsFragment(row.fee_name)) return "name_fragment";
  return null;
}
const SOD_THOUSANDS = 1_000;

const collapse = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The schedule line a report shows for a record. The shared source check finds the first line of
 * the document that states the amount under the fee's words, which can be another fee's line: for
 * Hancock Whitney's "Overdraft Charge/Overdraft Fee (each item)" $36 (row 66419) it found "Sustained
 * Overdraft Fee of $36.00" higher up the same document. The record's own stored excerpt (the line
 * it was read from) is used instead when it states the amount as this fee and appears in that same
 * stored text.
 */
export function recordSourceLine(line: string, checked: string, excerpt: string | null, amount: number, text: string | null): string {
  if (!excerpt || !text || !quoteStatesFigure(excerpt, amount)) return checked;
  // Only to replace a line that labels the amount as another fee, with one that labels it as this
  // fee: TD's "$3 monthly fee" excerpt must not hide the "Paper statements" its line names.
  if (!quoteNamesOtherFee(line, checked, amount) || !quoteNamesOwnFee(line, excerpt, amount)) return checked;
  return collapse(text).includes(collapse(excerpt)) ? excerpt : checked;
}

export interface MarketInstitution {
  institution_id: number;
  institution_name: string;
  city: string | null;
  state_code: string | null;
  charter_type: string | null;
  /** Deposits held in the market counties, whole dollars; null when not in the SOD. */
  market_deposits: number | null;
}

/** One published row behind a report amount, with the evidence it was checked against. */
export interface MarketFeeRecord {
  /** The published_fee_catalog row id; missing on copies saved before it was kept. */
  id?: number | null;
  amount: number;
  /** The fee's published name, which names the account or product when the bank does. */
  fee_name: string;
  /** The line of the bank's own document that states this amount. */
  source_line: string;
  source_url?: string | null;
  schedule_read_on?: string | null;
  /** The account the row is priced for, when the schedule names one (published_fee_catalog.account_product_type). */
  account_product?: string | null;
  /**
   * Priced for one named account as an exception to the general price (fee-stats.ts rule 11,
   * #1911): left out of the compared value when the institution also states a general price.
   * Missing on copies saved before it was kept, which count as general.
   */
  product_exception?: boolean;
}

export interface MarketFeeLine {
  institution_id: number;
  line: string;
  /** The published_fee_catalog row id of the first record; missing on older saved copies. */
  id?: number | null;
  amount: number;
  fee_name: string;
  source_url: string | null;
  updated_at: string | null;
  /** The day the stored copy of the schedule that states this fee was saved (YYYY-MM-DD). */
  schedule_read_on: string | null;
  /** The line of the bank's own document that states this fee. */
  source_line: string;
  /** The first record's account and rule 11 flag (MarketFeeRecord). */
  account_product?: string | null;
  product_exception?: boolean;
  /**
   * Every checked amount the institution states for this fee line, representative first,
   * when there is more than one (balance tiers, or two separate charges). With tiers, `amount`
   * is the value the index counts for the institution (`institutionValue`: the middle of its
   * prices, the highest for overdraft), so the report compares the way the medians are built.
   */
  tiers?: MarketFeeRecord[];
}

export interface CustomReportMarketData {
  subject: MarketInstitution & { asset_size: number | null };
  market: { basis: "branch_counties" | "hq_city"; county_fips: string[]; places: string[]; sod_year: number } | null;
  competitors: MarketInstitution[];
  /** Representative line per institution and fee line, subject included. */
  lines: MarketFeeLine[];
  /** Published rows left out because their source text does not state them, by reason. */
  dropped: Partial<Record<ReportDropReason, number>>;
  /**
   * The subject institution's own live records that passed a line's eligibility rules (category,
   * name, consumer basis, amount range) and were left out only because the shared source check
   * could not match them to its saved schedule. They make that line's comparison incomplete
   * (analysis.ts `incomplete`). Competitors' records never go here. Missing on older copies.
   */
  unmatchedOwn?: UnmatchedOwnRecord[];
}

/** One of the subject's eligible records that failed the shared source check (see `unmatchedOwn`). */
export interface UnmatchedOwnRecord {
  line: string;
  id: number | null;
  amount: number;
  fee_name: string;
  /** The record's own stored excerpt, when it has one. */
  excerpt: string | null;
  source_url: string | null;
  reason: SourceCheckFailure;
}

interface StoredText {
  text: string;
  url: string | null;
  readOn: string | null;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

const RULES_JSON = JSON.stringify(
  FEE_LINE_RULES.map((rule) => ({
    k: rule.key,
    source_keys: rule.sourceKeys,
    inc: rule.include,
    exc: rule.exclude,
    lo: rule.lo,
    hi: rule.hi,
    allow_zero: rule.allowZero,
  })),
);

interface MarketCountyRow {
  county_fips: string;
  year: number;
  city: string;
  state: string;
  basis: string;
}

/**
 * The counties that make up an institution's local market: up to MAX_MARKET_COUNTIES of
 * its own branch counties (in the state holding most of its deposits), or, for an
 * institution not in the Summary of Deposits (credit unions), its headquarters city's counties.
 * A credit union's stored number is its NCUA charter, which can equal an unrelated bank's FDIC
 * cert, so a credit union never matches SOD branches by number.
 */
async function loadMarketCounties(subject: {
  cert_number: string | null;
  charter_type: string | null;
  state_code: string | null;
  city: string | null;
}): Promise<MarketCountyRow[]> {
  // Compared as the integer the branch rows store, so the (cert, year) index applies.
  const fdicCert = subject.charter_type === "credit_union" ? null : sodCertNumber(subject.cert_number);
  // The headquarters city's branch spellings, folded (#2092): "SAINT PETERSBURG" on the record
  // still finds the branches filed under "ST. PETERSBURG".
  const hqSpellings = subject.city && subject.state_code ? await branchCitySpellings(subject.city, subject.state_code) : [];
  return sql<MarketCountyRow[]>`
    WITH latest AS (SELECT MAX(year) AS y FROM institution_branch_deposits),
    own_all AS (
      SELECT b.county_fips::text AS county_fips, b.year, MIN(b.city) AS city, MIN(b.state) AS state,
             SUM(COALESCE(b.deposits, 0)) AS deposits
      FROM institution_branch_deposits b, latest
      WHERE ${fdicCert}::int IS NOT NULL AND b.cert = ${fdicCert}::int
        AND b.year = latest.y AND b.county_fips IS NOT NULL
      GROUP BY b.county_fips, b.year
    ),
    -- The local market stays in the state of the county holding the most deposits.
    own AS (
      SELECT * FROM own_all
      WHERE state = (SELECT state FROM own_all ORDER BY deposits DESC LIMIT 1)
      ORDER BY deposits DESC
      LIMIT ${MAX_MARKET_COUNTIES}
    ),
    -- A city can span more than 3 counties: keep the ones holding most of its branches, then
    -- most of its deposits, then the lowest county code, so repeat runs pick the same counties.
    hq AS (
      SELECT b.county_fips::text AS county_fips, b.year, MIN(b.city) AS city, MIN(b.state) AS state
      FROM institution_branch_deposits b, latest
      WHERE NOT EXISTS (SELECT 1 FROM own)
        AND b.year = latest.y AND b.state = ${subject.state_code} AND UPPER(b.city) = ANY(${hqSpellings}::text[])
        AND b.county_fips IS NOT NULL
      GROUP BY b.county_fips, b.year
      ORDER BY COUNT(*) DESC, SUM(COALESCE(b.deposits, 0)) DESC, b.county_fips::text
      LIMIT ${MAX_MARKET_COUNTIES}
    )
    SELECT county_fips, year, city, state, 'branch_counties' AS basis FROM own
    UNION ALL
    SELECT county_fips, year, city, state, 'hq_city' AS basis FROM hq`;
}

export interface LocalMarketMember extends MarketInstitution {
  /** True for the institution the market was built around. */
  is_subject: boolean;
}

export interface LocalMarketMembers {
  basis: "branch_counties" | "hq_city";
  places: string[];
  /** The market counties, five-digit FIPS codes. */
  county_fips: string[];
  sod_year: number;
  members: LocalMarketMember[];
}

/**
 * Who competes in an institution's local market, by the same definition the custom report
 * uses: institutions with branches in the market counties (with their deposits there), plus
 * institutions headquartered in a market city that the Summary of Deposits does not cover.
 * Null when the institution has no market counties on file.
 */
export async function getLocalMarketMembers(institutionId: number): Promise<LocalMarketMembers | null> {
  const [subject] = await sql<
    { id: number; city: string | null; state_code: string | null; cert_number: string | null; charter_type: string | null }[]
  >`
    SELECT id, city, state_code, cert_number::text AS cert_number, charter_type FROM institution_sources WHERE id = ${institutionId}`;
  if (!subject) return null;
  const counties = await loadMarketCounties(subject);
  if (counties.length === 0) return null;
  const countyFips = counties.map((row) => String(row.county_fips));
  const sodYear = Number(counties[0].year);
  // Institutions headquartered in a market city, whatever spelling their record uses (#2092).
  const hqPlaces = await hqPlacesInBranchCounties(sodYear, countyFips);
  const rows = await sql<
    { institution_id: number; institution_name: string; city: string | null; state_code: string | null; charter_type: string | null; market_deposits: string | null }[]
  >`
    WITH branches AS (
      SELECT b.institution_id, b.state, UPPER(b.city) AS city, COALESCE(b.deposits, 0) AS deposits
      FROM institution_branch_deposits b
      WHERE b.year = ${sodYear} AND b.county_fips = ANY(${sodCountyCodes(countyFips)}::int[])
    ),
    rivals AS (
      SELECT institution_id, SUM(deposits) AS deposits FROM branches
      WHERE institution_id IS NOT NULL GROUP BY institution_id
      UNION
      SELECT s.id, NULL FROM institution_sources s
      WHERE (s.state_code || '|' || UPPER(s.city)) = ANY(${hqPlaces}::text[])
        AND NOT EXISTS (SELECT 1 FROM branches b2 WHERE b2.institution_id = s.id)
    ),
    members AS (
      SELECT institution_id, MAX(deposits) AS deposits FROM rivals GROUP BY institution_id
    )
    SELECT m.institution_id, s.institution_name, s.city, s.state_code, s.charter_type, m.deposits AS market_deposits
    FROM members m
    JOIN institution_sources s ON s.id = m.institution_id
    ORDER BY m.deposits DESC NULLS LAST, s.institution_name`;
  return {
    basis: counties[0].basis === "hq_city" ? "hq_city" : "branch_counties",
    places: [...new Set(counties.map((row) => `${row.city}, ${row.state}`))],
    county_fips: countyFips.map((fips) => fips.padStart(5, "0")),
    sod_year: sodYear,
    members: rows.map((row) => {
      const deposits = num(row.market_deposits);
      return {
        institution_id: Number(row.institution_id),
        institution_name: institutionDisplayName(row.institution_name),
        city: row.city,
        state_code: row.state_code,
        charter_type: row.charter_type,
        market_deposits: deposits === null ? null : deposits * SOD_THOUSANDS,
        is_subject: Number(row.institution_id) === institutionId,
      };
    }),
  };
}

export async function getCustomReportMarketData(institutionId: number): Promise<CustomReportMarketData | null> {
  const [subject] = await sql<
    { id: number; institution_name: string; city: string | null; state_code: string | null; charter_type: string | null; cert_number: string | null; asset_size: string | null }[]
  >`
    SELECT id, institution_name, city, state_code, charter_type, cert_number::text AS cert_number, asset_size
    FROM institution_sources WHERE id = ${institutionId}`;
  if (!subject) return null;

  const counties = await loadMarketCounties(subject);

  const subjectRow = {
    institution_id: Number(subject.id),
    institution_name: institutionDisplayName(subject.institution_name),
    city: subject.city,
    state_code: subject.state_code,
    charter_type: subject.charter_type,
    market_deposits: null,
    asset_size: num(subject.asset_size),
  };
  if (counties.length === 0) return { subject: subjectRow, market: null, competitors: [], lines: [], dropped: {}, unmatchedOwn: [] };

  const countyFips = counties.map((row) => String(row.county_fips));
  const sodYear = Number(counties[0].year);
  // Institutions headquartered in a market city, whatever spelling their record uses (#2092).
  const hqPlaces = await hqPlacesInBranchCounties(sodYear, countyFips);

  const rows = await sql<
    {
      institution_id: number;
      institution_name: string;
      city: string | null;
      state_code: string | null;
      charter_type: string | null;
      market_deposits: string | null;
      line: string | null;
      amount: string | null;
      fee_id: string | number | null;
      fee_name: string | null;
      account_product_type: string | null;
      product_exception: boolean | null;
      source_url: string | null;
      updated_at: string | null;
      source_document_id: string | null;
      takedown_pending: boolean | null;
      conditions: string | null;
    }[]
  >`
    WITH rules AS (
      SELECT * FROM jsonb_to_recordset(${RULES_JSON}::jsonb)
        AS r(k text, source_keys text[], inc text, exc text, lo numeric, hi numeric, allow_zero boolean)
    ),
    branches AS (
      SELECT b.institution_id, b.state, UPPER(b.city) AS city, COALESCE(b.deposits, 0) AS deposits
      FROM institution_branch_deposits b
      WHERE b.year = ${sodYear} AND b.county_fips = ANY(${sodCountyCodes(countyFips)}::int[])
    ),
    rivals AS (
      SELECT institution_id, SUM(deposits) AS deposits FROM branches
      WHERE institution_id IS NOT NULL GROUP BY institution_id
      UNION
      SELECT s.id, NULL FROM institution_sources s
      WHERE (s.state_code || '|' || UPPER(s.city)) = ANY(${hqPlaces}::text[])
        AND NOT EXISTS (SELECT 1 FROM branches b2 WHERE b2.institution_id = s.id)
    ),
    members AS (
      SELECT institution_id, MAX(deposits) AS deposits FROM rivals GROUP BY institution_id
      UNION
      SELECT ${institutionId}::bigint, NULL WHERE NOT EXISTS (SELECT 1 FROM rivals WHERE institution_id = ${institutionId})
    ),
    guarded AS (
      SELECT c.id AS fee_id, c.institution_id, r.k AS line, c.amount, c.fee_name, c.source_document_id,
             c.account_product_type, ${sql.unsafe(productExceptionSql("c", "canonical_fee_key"))} AS product_exception,
             COALESCE(c.document_url, c.source_url) AS source_url, c.updated_at,
             EXISTS (SELECT 1 FROM pipeline_feedback pf
                      WHERE pf.fee_published_id = c.id AND pf.kind = 'takedown_pending') AS takedown_pending,
             COALESCE(c.extraction_note, c.conditions) AS conditions
      FROM published_fee_catalog c
      JOIN rules r ON c.canonical_fee_key = ANY (r.source_keys)
      WHERE c.institution_id IN (SELECT institution_id FROM members)
        AND c.review_status = 'approved'
        AND c.amount IS NOT NULL
        AND COALESCE(c.is_fee_cap, false) = false
        AND c.fee_name ~* r.inc AND c.fee_name !~* r.exc
        -- Only sourced, explicitly consumer/both evidence may enter this comparison.
        AND ${sql.unsafe(statsRowFilter("c"))}
        AND ((c.amount BETWEEN r.lo AND r.hi AND c.amount > 0) OR (c.amount = 0 AND r.allow_zero))
    ),
    -- Every candidate, in preference order; the first one its source text supports is used.
    ranked AS (
      SELECT g.*, row_number() OVER (
               PARTITION BY institution_id, line
               ORDER BY (amount = 0),
                        (fee_name ~* '(online|mobile|internet|electronic|trace|business|commercial|cash management|renewal|\\mach\\M|\\mvia\\M|initiated|fax|recurring)'),
                        length(fee_name),
                        CASE WHEN line = 'monthly_maintenance' THEN amount ELSE -amount END) AS pref
      FROM guarded g
    )
    SELECT m.institution_id, s.institution_name, s.city, s.state_code, s.charter_type,
           m.deposits AS market_deposits, p.line, p.fee_id, p.amount, p.fee_name, p.account_product_type, p.product_exception, p.source_url, p.updated_at::text AS updated_at,
           p.source_document_id::text AS source_document_id, p.takedown_pending, p.conditions
    FROM members m
    JOIN institution_sources s ON s.id = m.institution_id
    LEFT JOIN ranked p ON p.institution_id = m.institution_id
    ORDER BY m.institution_id, p.line, p.pref`;

  // Each fee is checked against its own document's stored text. The legacy unlinked-row
  // fallback is retained defensively, but the consumer SQL boundary above excludes those
  // rows rather than using a different document to invent consumer applicability.
  const documentIds = [...new Set(rows.map((row) => row.source_document_id).filter((id): id is string => Boolean(id)))];
  const unlinkedInstitutions = [
    ...new Set(rows.filter((row) => row.line && !row.source_document_id).map((row) => Number(row.institution_id))),
  ];
  const texts = new Map<string, StoredText>();
  const textsByInstitution = new Map<number, StoredText[]>();
  if (documentIds.length > 0 || unlinkedInstitutions.length > 0) {
    const textRows = await sql<
      { source_document_id: string; institution_id: number; source_url: string | null; normalized_text: string | null; read_on: string | null }[]
    >`
      SELECT DISTINCT ON (source_document_id) source_document_id::text AS source_document_id, institution_id,
             source_url, normalized_text, updated_at::date::text AS read_on
      FROM agent_source_texts
      WHERE status = 'completed'
        AND (source_document_id::text = ANY(${documentIds}) OR institution_id = ANY(${unlinkedInstitutions}))
      ORDER BY source_document_id, updated_at DESC NULLS LAST, id DESC`;
    for (const row of textRows) {
      if (!row.normalized_text) continue;
      const stored = { text: row.normalized_text, url: row.source_url, readOn: row.read_on };
      texts.set(row.source_document_id, stored);
      const id = Number(row.institution_id);
      textsByInstitution.set(id, [...(textsByInstitution.get(id) ?? []), stored]);
    }
  }
  const includeByLine = new Map(FEE_LINE_RULES.map((rule) => [rule.key, rule.include]));
  const filled = new Map<string, MarketFeeLine>();
  const dropped: Partial<Record<ReportDropReason, number>> = {};
  const unmatchedOwn: UnmatchedOwnRecord[] = [];

  const competitors = new Map<number, MarketInstitution>();
  const lines: MarketFeeLine[] = [];
  for (const row of rows) {
    const id = Number(row.institution_id);
    if (id !== subjectRow.institution_id && !competitors.has(id)) {
      const deposits = num(row.market_deposits);
      competitors.set(id, {
        institution_id: id,
        institution_name: institutionDisplayName(row.institution_name),
        city: row.city,
        state_code: row.state_code,
        charter_type: row.charter_type,
        market_deposits: deposits === null ? null : deposits * SOD_THOUSANDS,
      });
    }
    const amount = num(row.amount);
    const slot = `${id}:${row.line}`;
    if (row.line && amount !== null && row.fee_name) {
      const problem = reportRowProblem({ fee_name: row.fee_name, takedown_pending: row.takedown_pending });
      if (problem) {
        dropped[problem] = (dropped[problem] ?? 0) + 1;
        continue;
      }
      const linked = row.source_document_id ? texts.get(row.source_document_id) : undefined;
      const candidates = linked ? [linked] : row.source_document_id ? [] : (textsByInstitution.get(id) ?? []);
      const include = includeByLine.get(row.line) ?? "";
      let check: ReturnType<typeof checkFeeAgainstSource> = { ok: false, reason: "no_source_text" };
      let source: StoredText | null = null;
      for (const candidate of candidates) {
        check = checkFeeAgainstSource(candidate.text, row.fee_name, amount, include, undefined, { sectionHeadingCategory: true });
        if (check.ok) {
          source = candidate;
          break;
        }
      }
      if (!check.ok) {
        dropped[check.reason] = (dropped[check.reason] ?? 0) + 1;
        // The subject's own eligible record, left out only by the source check: kept so the report
        // can say that line's comparison is missing an input (not a savings fee by its excerpt).
        const excerpt = catalogExcerpt(row.conditions);
        if (id === subjectRow.institution_id && !maintenanceLineIsNotChecking(row.line, excerpt ?? "")) {
          unmatchedOwn.push({
            line: row.line,
            id: row.fee_id === null ? null : Number(row.fee_id),
            amount,
            fee_name: row.fee_name,
            excerpt,
            source_url: row.source_url ?? null,
            reason: check.reason,
          });
        }
        continue;
      }
      // The line the record was read from, when its stored excerpt states the amount on this same
      // document; otherwise the first line the shared check matched (recordSourceLine).
      const sourceLine = recordSourceLine(row.line, check.sourceLine, catalogExcerpt(row.conditions), amount, source?.text ?? null);
      if (maintenanceLineIsNotChecking(row.line, sourceLine)) {
        dropped.not_checking = (dropped.not_checking ?? 0) + 1;
        continue;
      }
      const record: MarketFeeRecord = {
        id: row.fee_id === null ? null : Number(row.fee_id),
        amount,
        fee_name: row.fee_name,
        source_line: sourceLine,
        source_url: row.source_url ?? source?.url ?? null,
        schedule_read_on: source?.readOn ?? null,
        account_product: row.account_product_type ?? null,
        product_exception: row.product_exception === true,
      };
      const representative = filled.get(slot);
      if (representative) {
        // Every further checked amount for the same line is kept with its own evidence, so the
        // report can show each record behind the value it compares (custom-report/evidence.ts).
        const tiers = representative.tiers ?? [
          {
            id: representative.id ?? null,
            amount: representative.amount,
            fee_name: representative.fee_name,
            source_line: representative.source_line,
            source_url: representative.source_url,
            schedule_read_on: representative.schedule_read_on,
            account_product: representative.account_product ?? null,
            product_exception: representative.product_exception === true,
          },
        ];
        if (!tiers.some((tier) => tier.amount === amount && tier.source_line === sourceLine)) {
          representative.tiers = [...tiers, record];
        }
        continue;
      }
      const entry: MarketFeeLine = {
        institution_id: id,
        line: row.line,
        id: record.id,
        amount,
        fee_name: row.fee_name,
        source_url: row.source_url ?? source?.url ?? null,
        updated_at: row.updated_at ? row.updated_at.slice(0, 10) : null,
        schedule_read_on: source?.readOn ?? null,
        source_line: sourceLine,
        account_product: record.account_product,
        product_exception: record.product_exception,
      };
      filled.set(slot, entry);
      lines.push(entry);
    }
  }

  // One value per institution, the statistics contract's own (fee-stats.ts rules 2 and 11): the
  // general records when the institution also states a named account's exception price.
  for (const entry of lines) {
    if (entry.tiers && entry.tiers.length > 1) {
      const counted = statisticsRows(entry.tiers, (tier) => tier.product_exception === true);
      entry.amount = institutionValue(entry.line, counted.map((t) => t.amount));
    }
  }

  return {
    subject: subjectRow,
    market: {
      basis: counties[0].basis === "hq_city" ? "hq_city" : "branch_counties",
      county_fips: countyFips,
      places: [...new Set(counties.map((row) => `${row.city}, ${row.state}`))],
      sod_year: sodYear,
    },
    competitors: [...competitors.values()],
    lines,
    dropped,
    unmatchedOwn,
  };
}

const NAME_TOKEN_EXPANSIONS: Record<string, string> = {
  fcu: "federal credit union",
  cu: "credit union",
  natl: "national",
  nat: "national",
  bk: "bank",
  svgs: "savings",
  sb: "savings bank",
};
const LEGAL_SUFFIXES = new Set(["na", "inc", "co", "corp", "company", "corporation", "ltd", "llc"]);
const GENERIC_NAME_TOKENS = new Set([
  "bank", "credit", "union", "federal", "national", "first", "savings", "trust", "the", "and", "of",
  "community", "state", "citizens", "farmers", "merchants", "peoples", "security", "home", "american",
]);

/**
 * Folds the ways people type an institution's name onto one form: case, punctuation,
 * "&" vs "and", a leading "The", legal suffixes (N.A., Inc.) and common abbreviations
 * (FCU, CU). "The First National Bank of Elk City, N.A." and "first national bank of elk city"
 * normalize the same.
 */
export function normalizeInstitutionName(name: string): string {
  const tokens = name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’.]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .flatMap((token) => (NAME_TOKEN_EXPANSIONS[token] ?? token).split(" "));
  if (tokens[0] === "the") tokens.shift();
  while (tokens.length > 1 && LEGAL_SUFFIXES.has(tokens[tokens.length - 1])) tokens.pop();
  return tokens.join(" ");
}

/** The most distinctive word of a normalized name, used to narrow the lookup. */
function distinctiveToken(normalized: string): string | null {
  const tokens = normalized.split(" ").filter((t) => t.length >= 3);
  const specific = tokens.filter((t) => !GENERIC_NAME_TOKENS.has(t));
  const pool = specific.length > 0 ? specific : tokens;
  return pool.sort((a, b) => b.length - a.length)[0] ?? null;
}

/**
 * The institution a free-text name refers to, only when exactly one name matches: first
 * exactly (ignoring case), then after normalizeInstitutionName on both sides. Two or more
 * matches stay unmatched, so James looks it up rather than quoting the wrong institution.
 */
export async function findInstitutionIdByName(name: string): Promise<number | null> {
  const trimmed = name.trim();
  if (trimmed.length < 3) return null;
  const exact = await sql<{ id: number }[]>`
    SELECT id FROM institution_sources WHERE lower(institution_name) = lower(${trimmed}) LIMIT 2`;
  if (exact.length === 1) return Number(exact[0].id);
  if (exact.length > 1) return null;

  const wanted = normalizeInstitutionName(trimmed);
  const token = distinctiveToken(wanted);
  if (!token) return null;
  const candidates = await sql<{ id: number; institution_name: string }[]>`
    SELECT id, institution_name FROM institution_sources
    WHERE institution_name ILIKE ${"%" + token + "%"}
    LIMIT 2000`;
  const matches = candidates.filter((row) => normalizeInstitutionName(row.institution_name) === wanted);
  return matches.length === 1 ? Number(matches[0].id) : null;
}
