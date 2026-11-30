import { sql, withTransaction } from "./connection";
import {
  parseSavedPeerDimensions,
  storedSavedPeerDimensions,
  type SavedPeerDimensions,
} from "@/lib/hamilton/saved-peer-dimensions";

export interface SavedPeerSet {
  id: number;
  name: string;
  tiers: string | null;
  districts: string | null;
  charter_type: string | null;
  created_by: string;
  created_at: string;
  /** Hand-picked peers; when set, the peers are exactly these institutions. */
  institution_ids: number[] | null;
  states: string[] | null;
  /** The workspace (institution) the set belongs to, shared with its members; null for a personal set. */
  institution_id: number | null;
  /** "Use for all charts": the default peer group for its workspace, or for its owner when personal. */
  is_default: boolean;
  /**
   * The wider dimensions (asset range in dollars, regulator, credit union charter, holding
   * company), from the `filters` jsonb column. Null for a group defined only by the columns above.
   */
  advanced?: SavedPeerDimensions | null;
}

export interface PeerSetFilterInput {
  charter_type?: string;
  asset_tiers?: string[];
  fed_districts?: number[];
  states?: string[];
  institution_ids?: number[];
  /** Stored in the `filters` jsonb column; the dimensions above keep their own columns. */
  advanced?: SavedPeerDimensions | null;
}

const columns = () => sql`
  s.id, s.name, s.tiers, s.districts, s.charter_type, s.created_by, s.created_at,
  s.institution_ids, s.states, s.institution_id, COALESCE(s.is_default, false) AS is_default,
  s.filters
`;

/** True when the user is an active member of the set's workspace. */
const memberOf = (userId: string) => sql`
  EXISTS (
    SELECT 1 FROM institution_workspace_memberships m
     WHERE m.institution_id = s.institution_id
       AND m.user_id::text = ${userId}
       AND m.membership_status = 'active'
  )
`;

function mapRow(row: Record<string, unknown>): SavedPeerSet {
  const ids = Array.isArray(row.institution_ids) ? (row.institution_ids as unknown[]).map(Number) : null;
  const states = Array.isArray(row.states) ? (row.states as unknown[]).map(String) : null;
  return {
    id: Number(row.id),
    name: String(row.name ?? ""),
    tiers: (row.tiers as string | null) ?? null,
    districts: (row.districts as string | null) ?? null,
    charter_type: (row.charter_type as string | null) ?? null,
    created_by: String(row.created_by ?? ""),
    created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at ?? ""),
    institution_ids: ids && ids.length > 0 ? ids : null,
    states: states && states.length > 0 ? states : null,
    institution_id: row.institution_id == null ? null : Number(row.institution_id),
    is_default: row.is_default === true,
    advanced: parseSavedPeerDimensions(row.filters),
  };
}

/** Holding company names by RSSD id, from the institutions that report them. */
export async function getHoldingCompanyNames(rssds: string[]): Promise<Map<string, string>> {
  if (rssds.length === 0) return new Map();
  const rows = await sql`
    SELECT holding_company_rssd, MAX(holding_company_name) AS name
      FROM institution_sources
     WHERE holding_company_rssd = ANY(${rssds}::text[])
     GROUP BY holding_company_rssd
  ` as { holding_company_rssd: unknown; name: string | null }[];
  return new Map(rows.filter((row) => row.name).map((row) => [String(row.holding_company_rssd), String(row.name)]));
}

/**
 * The holding company's name for sets that keep one, in one query. A failed lookup leaves the
 * names out (the summary then says the name is not on record); the group itself is unchanged.
 */
async function withDisplayNames(sets: SavedPeerSet[]): Promise<SavedPeerSet[]> {
  const rssds = [...new Set(sets.flatMap((set) => (set.advanced?.holding_company_rssd ? [set.advanced.holding_company_rssd] : [])))];
  if (rssds.length === 0) return sets;
  const names = await getHoldingCompanyNames(rssds).catch(() => new Map<string, string>());
  return sets.map((set) => {
    const name = set.advanced?.holding_company_rssd ? names.get(set.advanced.holding_company_rssd) : undefined;
    return name && set.advanced ? { ...set, advanced: { ...set.advanced, holding_company_name: name } } : set;
  });
}

/**
 * The peer sets a user can see: their own personal sets, the workspace sets they wrote while
 * they are still an active member of that workspace, plus every set of the workspace they are
 * working in (when they are an active member of it). Workspace sets come first. A member who
 * leaves or is removed keeps none of the team's sets, their own included (#1922).
 */
export async function getSavedPeerSets(
  userId: string,
  workspaceInstitutionId?: number | null,
): Promise<SavedPeerSet[]> {
  const workspace = workspaceInstitutionId ?? null;
  const rows = await sql`
    SELECT ${columns()}
    FROM saved_peer_sets s
    WHERE (s.created_by = ${userId} AND (s.institution_id IS NULL OR ${memberOf(userId)}))
       OR (${workspace}::int IS NOT NULL AND s.institution_id = ${workspace}::int AND ${memberOf(userId)})
    ORDER BY (s.institution_id IS NULL), s.created_at DESC
  ` as Record<string, unknown>[];
  return withDisplayNames(rows.map(mapRow));
}

/** One set the user can use: their own personal set, or one of a workspace they are an active member of. */
export async function getSavedPeerSetById(
  id: number,
  userId: string,
): Promise<SavedPeerSet | null> {
  const rows = await sql`
    SELECT ${columns()}
    FROM saved_peer_sets s
    WHERE s.id = ${id}
      AND ((s.institution_id IS NULL AND s.created_by = ${userId}) OR (s.institution_id IS NOT NULL AND ${memberOf(userId)}))
    LIMIT 1
  ` as Record<string, unknown>[];
  return rows[0] ? (await withDisplayNames([mapRow(rows[0])]))[0] : null;
}

/**
 * The default sets that could apply: the workspace's default (only when the user is an active
 * member of it) and the user's own personal default. The caller picks between them.
 */
export async function getDefaultPeerSets(params: {
  userId: string;
  institutionId: number | null;
}): Promise<SavedPeerSet[]> {
  const workspace = params.institutionId ?? null;
  const rows = await sql`
    SELECT ${columns()}
    FROM saved_peer_sets s
    WHERE s.is_default
      AND (
        (s.institution_id IS NULL AND s.created_by = ${params.userId})
        OR (${workspace}::int IS NOT NULL AND s.institution_id = ${workspace}::int AND ${memberOf(params.userId)})
      )
  ` as Record<string, unknown>[];
  return rows.map(mapRow);
}

/**
 * The workspace a user's new peer sets belong to: their selected bank, when they are an
 * active member of its workspace. Null means their sets are personal.
 */
export async function getPeerSetWorkspace(
  userId: string,
): Promise<{ institutionId: number; role: string } | null> {
  const rows = await sql`
    SELECT c.selected_institution_id AS institution_id, m.membership_role AS role
    FROM hamilton_workspace_contexts c
    JOIN institution_workspace_memberships m
      ON m.institution_id = c.selected_institution_id
     AND m.user_id = c.user_id
     AND m.membership_status = 'active'
    WHERE c.user_id::text = ${userId}
    ORDER BY m.granted_at DESC
    LIMIT 1
  ` as { institution_id: number | string; role: string }[];
  const row = rows[0];
  return row ? { institutionId: Number(row.institution_id), role: String(row.role) } : null;
}

function filterValues(filters: PeerSetFilterInput) {
  // Hand-picked peers are exactly those institutions, so no wider dimension is kept with them.
  const advanced = filters.institution_ids?.length ? null : parseSavedPeerDimensions(filters.advanced ?? null);
  return {
    tiers: filters.asset_tiers?.length ? filters.asset_tiers.join(",") : null,
    districts: filters.fed_districts?.length ? filters.fed_districts.join(",") : null,
    charter_type: filters.charter_type ?? null,
    states: filters.states?.length ? filters.states : null,
    institution_ids: filters.institution_ids?.length ? filters.institution_ids : null,
    filters: advanced ? JSON.stringify(storedSavedPeerDimensions(advanced)) : null,
  };
}

export async function savePeerSet(
  name: string,
  filters: PeerSetFilterInput,
  userId: string,
  institutionId: number | null = null,
): Promise<number> {
  const v = filterValues(filters);
  const [row] = await sql`
    INSERT INTO saved_peer_sets (name, tiers, districts, charter_type, states, institution_ids, filters, institution_id, created_by)
    VALUES (
      ${name},
      ${v.tiers},
      ${v.districts},
      ${v.charter_type},
      ${v.states}::text[],
      ${v.institution_ids}::int[],
      ${v.filters}::jsonb,
      ${institutionId},
      ${userId}
    )
    RETURNING id
  `;
  // id is a bigint and arrives as text ("5"); callers compare it with SavedPeerSet.id, a number.
  return Number(row.id);
}

/**
 * Who may change a set: the creator of a personal set, or an active non-viewer member of a
 * workspace set's workspace. Writing a workspace set gives no lasting right to it: once the
 * creator leaves the team, only its current members may change it (#1922).
 */
const editableBy = (userId: string, db: typeof sql = sql) => db`
  ((s.institution_id IS NULL AND s.created_by = ${userId}) OR (s.institution_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM institution_workspace_memberships m
     WHERE m.institution_id = s.institution_id
       AND m.user_id::text = ${userId}
       AND m.membership_status = 'active'
       AND m.membership_role <> 'viewer'
  )))
`;

export async function updatePeerSet(
  id: number,
  name: string,
  filters: PeerSetFilterInput,
  userId: string,
): Promise<boolean> {
  const v = filterValues(filters);
  const result = await sql`
    UPDATE saved_peer_sets s SET
      name = ${name},
      tiers = ${v.tiers},
      districts = ${v.districts},
      charter_type = ${v.charter_type},
      states = ${v.states}::text[],
      institution_ids = ${v.institution_ids}::int[],
      filters = ${v.filters}::jsonb
    WHERE s.id = ${id} AND ${editableBy(userId)}
  `;
  return result.count > 0;
}

/**
 * Make a set the default ("Use for all charts") for its scope, clearing the scope's other
 * default first so the one-default unique indexes hold. With `id` null, clears the default
 * for the given scope instead. Returns the scope changed (`institutionId` null = personal),
 * or null when the user may not change it.
 */
export async function setDefaultPeerSet(params: {
  id: number | null;
  userId: string;
  institutionId: number | null;
}): Promise<{ institutionId: number | null } | null> {
  const { id, userId } = params;
  return withTransaction(async (tx) => {
    let scope: number | null = params.institutionId;
    if (id !== null) {
      const rows = await tx`
        SELECT s.institution_id FROM saved_peer_sets s WHERE s.id = ${id} AND ${editableBy(userId, tx)} LIMIT 1
      ` as { institution_id: number | null }[];
      if (!rows[0]) return null;
      scope = rows[0].institution_id == null ? null : Number(rows[0].institution_id);
    }
    if (scope === null) {
      await tx`UPDATE saved_peer_sets SET is_default = false WHERE is_default AND institution_id IS NULL AND created_by = ${userId}`;
    } else {
      const allowed = await tx`
        SELECT 1 FROM institution_workspace_memberships m
         WHERE m.institution_id = ${scope} AND m.user_id::text = ${userId}
           AND m.membership_status = 'active' AND m.membership_role <> 'viewer'
         LIMIT 1
      `;
      if (allowed.length === 0) return null;
      await tx`UPDATE saved_peer_sets SET is_default = false WHERE is_default AND institution_id = ${scope}`;
    }
    if (id !== null) await tx`UPDATE saved_peer_sets SET is_default = true WHERE id = ${id}`;
    return { institutionId: scope };
  });
}

export async function deletePeerSet(id: number, userId: string): Promise<boolean> {
  const result = await sql`
    DELETE FROM saved_peer_sets s WHERE s.id = ${id} AND ${editableBy(userId)}
  `;
  return result.count > 0;
}

/** Names of the given institutions (for chosen-peer chips); unknown ids are left out. */
export async function getPeerInstitutionNames(ids: number[]): Promise<Map<number, string>> {
  const clean = [...new Set(ids.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  if (clean.length === 0) return new Map();
  const rows = await sql`
    SELECT id, institution_name FROM institution_sources WHERE id = ANY(${clean}::int[])
  ` as { id: number | string; institution_name: string }[];
  return new Map(rows.map((row) => [Number(row.id), String(row.institution_name)]));
}
