import { PEER_REGULATORS, type PeerRegulator } from "@/lib/peer-set-dimensions";

/*
 * The dimensions a saved Hamilton peer group keeps beyond charter, asset tier, Fed district,
 * states and hand-picked institutions: an asset range in dollars, regulators, the credit union
 * charter and a holding company. They live in saved_peer_sets.filters (jsonb); the basic
 * dimensions keep their own columns, so older rows and readers are unchanged. They are resolved
 * into exact institutions by src/lib/data-store/peer-sets.ts, the definition the API and the
 * public pages share. Client-safe, so the Settings form uses the same rules as the server.
 */
export const PEER_REGULATOR_LABELS = PEER_REGULATORS;
export const SAVED_PEER_REGULATORS = Object.keys(PEER_REGULATORS) as PeerRegulator[];
export const CU_CHARTERS = ["federal", "state"] as const;
export type CuCharter = (typeof CU_CHARTERS)[number];

const DOLLARS_PER_MILLION = 1_000_000;

export interface SavedPeerDimensions {
  /** Total assets in whole dollars, inclusive. */
  asset_min?: number;
  asset_max?: number;
  regulators?: PeerRegulator[];
  cu_charter?: CuCharter;
  holding_company_rssd?: string;
  /** Display only, looked up when a saved group is loaded; never stored or parsed from storage. */
  holding_company_name?: string;
}

const DIMENSION_KEYS = ["asset_min", "asset_max", "regulators", "cu_charter", "holding_company_rssd"] as const;

export function hasSavedPeerDimensions(dims: SavedPeerDimensions | null | undefined): dims is SavedPeerDimensions {
  return Boolean(dims) && DIMENSION_KEYS.some((key) => dims![key] !== undefined);
}

/** The stored dimensions only (no display names), ready for the jsonb column. */
export function storedSavedPeerDimensions(dims: SavedPeerDimensions): SavedPeerDimensions {
  const stored: SavedPeerDimensions = {};
  for (const key of DIMENSION_KEYS) {
    if (dims[key] !== undefined) (stored as Record<string, unknown>)[key] = dims[key];
  }
  return stored;
}

const asDollars = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined;

/**
 * The stored jsonb read back into dimensions. Anything malformed is left out, never guessed:
 * a value of the wrong type, an unknown regulator, a reversed asset range (both bounds dropped).
 * Keys this module does not know are ignored. Null when nothing usable is stored.
 */
export function parseSavedPeerDimensions(raw: unknown): SavedPeerDimensions | null {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const dims: SavedPeerDimensions = {};
  const min = asDollars(v.asset_min);
  const max = asDollars(v.asset_max);
  if (min === undefined || max === undefined || min <= max) {
    if (min !== undefined) dims.asset_min = min;
    if (max !== undefined) dims.asset_max = max;
  }
  if (Array.isArray(v.regulators)) {
    const regulators = [...new Set(v.regulators.filter((r): r is PeerRegulator =>
      typeof r === "string" && (SAVED_PEER_REGULATORS as string[]).includes(r)))];
    if (regulators.length) dims.regulators = regulators;
  }
  if (v.cu_charter === "federal" || v.cu_charter === "state") dims.cu_charter = v.cu_charter;
  if (typeof v.holding_company_rssd === "string" && /^\d{1,12}$/.test(v.holding_company_rssd.trim())) {
    dims.holding_company_rssd = v.holding_company_rssd.trim();
  }
  return hasSavedPeerDimensions(dims) ? dims : null;
}

export type SavedPeerDimensionsField = "assets" | "regulators" | "cu_charter" | "holding_company_rssd";

export type SavedPeerDimensionsForm =
  | { ok: true; dims: SavedPeerDimensions | null }
  | { ok: false; error: string; field: SavedPeerDimensionsField };

/** "1,500" or "$500" as a number of millions; blank is undefined; anything else is NaN. */
function millions(raw: string | null): number | undefined {
  const text = (raw ?? "").replace(/[$,\s]/g, "");
  if (text === "") return undefined;
  return /^\d+(\.\d+)?$/.test(text) ? Number(text) : Number.NaN;
}

/**
 * The form's wider dimensions (asset range typed in $ millions, regulators, credit union
 * charter, holding company), checked by the one rule the form and the server share.
 */
export function parseSavedPeerDimensionsForm(
  form: Pick<FormData, "get" | "getAll">,
  charterType: string | null,
): SavedPeerDimensionsForm {
  const text = (key: string) => {
    const value = form.get(key);
    return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
  };
  const dims: SavedPeerDimensions = {};
  const min = millions(text("asset_min_m"));
  const max = millions(text("asset_max_m"));
  if (Number.isNaN(min) || Number.isNaN(max)) {
    return { ok: false, error: "Enter total assets as a number in $ millions, for example 500.", field: "assets" };
  }
  if (min !== undefined && max !== undefined && min > max) {
    return { ok: false, error: "The lowest total assets can't be more than the highest.", field: "assets" };
  }
  if (min !== undefined) dims.asset_min = Math.round(min * DOLLARS_PER_MILLION);
  if (max !== undefined) dims.asset_max = Math.round(max * DOLLARS_PER_MILLION);

  const regulators = [...new Set(form.getAll("regulators").map(String).filter(Boolean))];
  if (regulators.some((r) => !(SAVED_PEER_REGULATORS as string[]).includes(r))) {
    return { ok: false, error: "Choose regulators from the list.", field: "regulators" };
  }
  if (charterType === "bank" && regulators.includes("ncua")) {
    return { ok: false, error: "The NCUA regulates credit unions, not banks. Change the charter or the regulator.", field: "regulators" };
  }
  if (regulators.length) dims.regulators = regulators as PeerRegulator[];

  const cuCharter = text("cu_charter");
  if (cuCharter !== null) {
    if (cuCharter !== "federal" && cuCharter !== "state") {
      return { ok: false, error: "Choose a federal or state charter.", field: "cu_charter" };
    }
    if (charterType === "bank") {
      return { ok: false, error: 'A credit union charter applies only to credit unions. Choose "Credit unions only" or "Banks and credit unions".', field: "cu_charter" };
    }
    dims.cu_charter = cuCharter;
  }

  const rssd = text("holding_company_rssd");
  if (rssd !== null) {
    if (!/^\d{1,12}$/.test(rssd)) {
      return { ok: false, error: "That holding company isn't on record. Clear the holding company box and save again.", field: "holding_company_rssd" };
    }
    dims.holding_company_rssd = rssd;
  }
  return { ok: true, dims: hasSavedPeerDimensions(dims) ? dims : null };
}

function formatDollars(value: number): string {
  if (value >= 1e9) return `$${+(value / 1e9).toFixed(1)}B`;
  if (value >= 1e6) return `$${+(value / 1e6).toFixed(1)}M`;
  return `$${value.toLocaleString("en-US")}`;
}

/** Short plain-words parts for a saved group's summary line and default name. */
export function describeSavedPeerDimensions(dims: SavedPeerDimensions): string[] {
  const parts: string[] = [];
  if (dims.asset_min !== undefined && dims.asset_max !== undefined) parts.push(`Total assets ${formatDollars(dims.asset_min)} to ${formatDollars(dims.asset_max)}`);
  else if (dims.asset_min !== undefined) parts.push(`Total assets at least ${formatDollars(dims.asset_min)}`);
  else if (dims.asset_max !== undefined) parts.push(`Total assets at most ${formatDollars(dims.asset_max)}`);
  if (dims.regulators?.length) parts.push(`Regulator: ${dims.regulators.map((r) => PEER_REGULATOR_LABELS[r]).join(", ")}`);
  if (dims.cu_charter) parts.push(dims.cu_charter === "federal" ? "Federally chartered credit unions" : "State-chartered credit unions");
  if (dims.holding_company_rssd) {
    parts.push(dims.holding_company_name ? `Same holding company: ${dims.holding_company_name}` : "Same holding company (name not on record)");
  }
  return parts;
}
