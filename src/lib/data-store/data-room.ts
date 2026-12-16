import { sql } from "@/lib/data-store/connection";

type SqlTag = typeof sql;

/**
 * The Data room's numbers (#1122 step 5): what we hold, and the data piles that only a data change
 * clears. Read-only, one query; about 0.8 s on production (2026-10-13).
 */
export interface DataRoomCounts {
  liveInstitutions: number;
  liveFees: number;
  liveRateFees: number;
  /**
   * Live dollar fees at institutions that no longer operate (#1200): exactly the rows Hamilton's
   * closed-institution takedown selects (`closedInstitutionSql`), so 'dormant' (a quiet website,
   * not a closed bank) is not counted.
   */
  closedInstitutionFees: number;
  closedInstitutions: number;
  /** Institutions whose city is exactly 15 characters, the cut-off width (#1213); some are real names. */
  cityAtLimit: number;
  /** Pro accounts' own institutions with fewer than PRO_INSTITUTION_MIN_FEES live dollar fees (#1078). */
  proInstitutionsBelowMinimum: number;
}

/**
 * A Pro account's own institution with fewer live dollar fees than this is a gap Atlas works first
 * (#1078): 6 of 22 real Pro questions got "Hamilton has 0 of your published fees on file".
 */
export const PRO_INSTITUTION_MIN_FEES = 3;

/**
 * Live catalog rows for one institution, counted exactly as Atlas's pro_institution tier counts
 * them (priority-institutions.ts), so Hamilton's "queued" note matches what Atlas will do (#1388).
 */
export async function countCatalogFees(institutionId: number, db: SqlTag = sql): Promise<number> {
  const [row] = await db<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM published_fee_catalog WHERE institution_id = ${institutionId}
  `;
  return Number(row?.n ?? 0);
}

/** The Atlas source field width that cut city names ("Colorado Spring"). */
export const CITY_CUT_WIDTH = 15;

/**
 * Counts closed institutions with the takedown's own rule (`closedInstitutionSql("inst")` in
 * hamilton/closed-institution.ts; a test holds the two equal). It used `status <> 'active'`, which
 * also counted 'dormant' banks: on Dec 13 the Sunday email asked James to decide on "16 live fees
 * at 1 closed institution", and that institution was Stock Yards Bank & Trust, open and FDIC-insured
 * (cert 258), marked dormant because its website refused our fetches.
 */
export async function readDataRoomCounts(db: SqlTag = sql): Promise<DataRoomCounts> {
  const [row] = await db<Record<string, number>[]>`
    WITH closed AS (
      SELECT pc.institution_id
        FROM published_fee_catalog pc
        JOIN institution_sources inst ON inst.id = pc.institution_id
       WHERE (inst.status = 'inactive' OR inst.closed_date IS NOT NULL)
    )
    SELECT
      (SELECT COUNT(DISTINCT institution_id) FROM published_fee_catalog)::int AS live_institutions,
      (SELECT COUNT(*) FROM published_fee_catalog)::int AS live_fees,
      (SELECT COUNT(*) FROM published_fee_rate_catalog)::int AS live_rate_fees,
      (SELECT COUNT(*) FROM closed)::int AS closed_fees,
      (SELECT COUNT(DISTINCT institution_id) FROM closed)::int AS closed_institutions,
      (SELECT COUNT(*) FROM institution_sources WHERE length(btrim(city)) = ${CITY_CUT_WIDTH})::int AS city_at_limit,
      (SELECT COUNT(DISTINCT pro.institution_id)
         FROM institution_workspace_memberships pro
        WHERE pro.membership_status = 'active'
          AND (SELECT COUNT(*) FROM published_fee_catalog own WHERE own.institution_id = pro.institution_id)
              < ${PRO_INSTITUTION_MIN_FEES}::int)::int AS pro_below_minimum
  `;
  return {
    liveInstitutions: Number(row?.live_institutions ?? 0),
    liveFees: Number(row?.live_fees ?? 0),
    liveRateFees: Number(row?.live_rate_fees ?? 0),
    closedInstitutionFees: Number(row?.closed_fees ?? 0),
    closedInstitutions: Number(row?.closed_institutions ?? 0),
    cityAtLimit: Number(row?.city_at_limit ?? 0),
    proInstitutionsBelowMinimum: Number(row?.pro_below_minimum ?? 0),
  };
}
