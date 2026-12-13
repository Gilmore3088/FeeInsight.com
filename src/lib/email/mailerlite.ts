/**
 * Optional MailerLite sync for confirmed email-capture leads. Off unless
 * MAILERLITE_SYNC_ENABLED=true and MAILERLITE_API_KEY is set. Leads sync only
 * after double opt-in (confirm) and are marked unsubscribed on unsubscribe, so
 * MailerLite never holds an address that has not confirmed.
 *
 * Plain fetch, no SDK. Never throws into request paths. A call that fails for a passing
 * reason (network, 429, 5xx) is tried up to three times; a group change that still fails makes
 * the result "failed", so callers never report a sync that only half happened.
 */
import {
  STATE_GROUP_PREFIX,
  listGroups,
  nationalGroupId,
  stateGroupName,
  toStateGroups,
} from "@/lib/agents/marketing/mailerlite-campaigns";
import { abBucketField } from "@/lib/agents/growth/email-test-rules";
import { MONTHLY_OFFER_FIELDS, PRO_MONTHLY_OFFER } from "./monthly-offer";

const MAILERLITE_SUBSCRIBERS_ENDPOINT = "https://connect.mailerlite.com/api/subscribers";
/** Per try, in the Stripe webhook: one call's three tries and two waits take about 11 seconds at most. */
const PRO_SYNC_TIMEOUT_MS = 3_000;

export type MailerLiteSyncResult =
  | { status: "synced"; subscriberId: string | null }
  | { status: "disabled"; reason: string }
  | { status: "failed"; error: string };

export interface MailerLiteLeadInput {
  email: string;
  subscribed: boolean;
  /** Comma-separated lead sources, stored on a MailerLite custom field when configured. */
  source?: string | null;
  /**
   * Two-letter state the reader chose; they join that state's group for its monthly edition
   * and leave any other state group. Null leaves their state group as it is.
   */
  state?: string | null;
  /**
   * True only right after the reader clicked a confirm link. MailerLite keeps an address that
   * unsubscribed earlier unsubscribed unless the upsert says to resubscribe it, and only a
   * fresh double opt-in may do that.
   */
  reconfirmed?: boolean;
  /**
   * Custom fields the lifecycle emails read (report_name, report_url, report_finding,
   * report_finding_title, report_finding_cta, follow_name, follow_url). Each field must exist in MailerLite; a null value is left out.
   */
  fields?: Record<string, string | null>;
}

export function isMailerLiteSyncEnabled() {
  return (
    (process.env.MAILERLITE_SYNC_ENABLED || "").trim().toLowerCase() === "true" &&
    Boolean((process.env.MAILERLITE_API_KEY || "").trim())
  );
}

// Each person runs one lifecycle sequence at a time (James, Oct 17). Highest intent wins:
// Pro customers, then report requests, then institution/state followers, then free research
// subscribers. Sources outside these sets (account sign-ups, contact forms, paid report quotes)
// join no lifecycle group; they still get the monthly edition.
// report_download: a reader who downloaded a published report through its email gate.
const REPORT_GROUP_SOURCES = new Set(["report_national", "report_district", "capture_report_sample", "capture_homepage", "report_download"]);
const WATCHER_GROUP_SOURCES = new Set(["capture_institution", "capture_state"]);
const NEWSLETTER_GROUP_SOURCES = new Set(["newsletter", "capture_national_index"]);

const env = (name: string) => (process.env[name] || "").trim();

/** Lifecycle group ids, highest intent first; unset ones are left out. */
export function lifecycleGroupIds(): string[] {
  return ["MAILERLITE_PRO_GROUP_ID", "MAILERLITE_REPORT_GROUP_ID", "MAILERLITE_WATCHER_GROUP_ID", "MAILERLITE_GROUP_ID"]
    .map(env)
    .filter(Boolean);
}

/** The lifecycle group a lead's sources call for, or "" when none does. */
export function mailerLiteGroupForSource(source?: string | null): string {
  const sources = new Set((source || "").split(",").map((s) => s.trim()).filter(Boolean));
  const has = (set: Set<string>) => [...sources].some((s) => set.has(s));
  if (has(REPORT_GROUP_SOURCES) && env("MAILERLITE_REPORT_GROUP_ID")) return env("MAILERLITE_REPORT_GROUP_ID");
  if (has(WATCHER_GROUP_SOURCES) && env("MAILERLITE_WATCHER_GROUP_ID")) return env("MAILERLITE_WATCHER_GROUP_ID");
  if (has(NEWSLETTER_GROUP_SOURCES)) return env("MAILERLITE_GROUP_ID");
  return "";
}

/**
 * Which lifecycle group to join and which to leave, given the ones the subscriber is in now.
 * Nobody joins a sequence while in one of equal or higher intent (a Pro customer gets no
 * nurture at all), and joining a higher one leaves the lower ones.
 */
export function planLifecycleGroups(target: string, current: Set<string>): { join: string | null; leave: string[] } {
  const ranked = lifecycleGroupIds();
  const rank = (id: string) => ranked.indexOf(id);
  if (!target || rank(target) < 0) return { join: null, leave: [] };
  const held = ranked.filter((id) => current.has(id));
  if (held.some((id) => rank(id) <= rank(target))) return { join: null, leave: [] };
  return { join: target, leave: held };
}

export function buildMailerLitePayload(input: MailerLiteLeadInput, stateGroupId?: string | null) {
  const sourceField = env("MAILERLITE_SOURCE_FIELD");
  const payload: Record<string, unknown> = {
    email: input.email,
    status: input.subscribed ? "active" : "unsubscribed",
  };
  // The lifecycle group is added after the upsert (planLifecycleGroups), once the subscriber's
  // current groups are known, so nobody is dropped into an overlapping sequence.
  if (input.subscribed && stateGroupId) payload.groups = [stateGroupId];
  if (input.subscribed && input.reconfirmed) payload.resubscribe = true;
  const fields: Record<string, string> = {};
  if (sourceField && input.source) fields[sourceField] = input.source;
  for (const [key, value] of Object.entries(input.fields ?? {})) if (value) fields[key] = value;
  // The email A/B bucket (A or B, fixed per address), only once James switches tests on.
  if (input.subscribed) Object.assign(fields, abBucketField(input.email));
  if (Object.keys(fields).length) payload.fields = fields;
  return payload;
}

function apiBase() {
  return (process.env.MAILERLITE_SUBSCRIBERS_ENDPOINT || MAILERLITE_SUBSCRIBERS_ENDPOINT).replace(/\/subscribers\/?$/, "");
}

function authHeaders() {
  return {
    Authorization: `Bearer ${(process.env.MAILERLITE_API_KEY || "").trim()}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
}

/** Waits before the second and third try of a call that failed for a reason worth retrying. */
export const MAILERLITE_RETRY_DELAYS_MS = [400, 1_200] as const;

/** Network errors, rate limits and server errors pass; anything else (a 4xx) won't on a retry. */
export function isTransientMailerLiteStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * One MailerLite call, tried up to three times when it fails for a passing reason (network
 * error, timeout, 429 or 5xx). Each try gets its own timeout. The last answer is returned
 * and the last network error is thrown, so callers still see what happened.
 */
async function mailerLiteFetch(url: string, init: RequestInit, timeoutMs?: number): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const last = attempt >= MAILERLITE_RETRY_DELAYS_MS.length;
    try {
      const response = await fetch(url, timeoutMs ? { ...init, signal: AbortSignal.timeout(timeoutMs) } : init);
      if (last || !isTransientMailerLiteStatus(response.status)) return response;
    } catch (error) {
      if (last) throw error;
    }
    await wait(MAILERLITE_RETRY_DELAYS_MS[attempt]);
  }
}

/**
 * Adds or removes one group membership. Returns null when it worked, else what went wrong.
 * Leaving a group the subscriber is not in (404) counts as done.
 */
async function changeGroup(id: string, groupId: string, method: "POST" | "DELETE", timeoutMs?: number): Promise<string | null> {
  try {
    const response = await mailerLiteFetch(`${apiBase()}/subscribers/${id}/groups/${groupId}`, { method, headers: authHeaders() }, timeoutMs);
    if (response.ok || (method === "DELETE" && response.status === 404)) return null;
    return `${method === "POST" ? "joining" : "leaving"} group ${groupId} failed: HTTP ${response.status}`;
  } catch (error) {
    return `${method === "POST" ? "joining" : "leaving"} group ${groupId} failed: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** The subscriber was saved but some group changes failed: an honest "failed" naming them. */
function groupFailure(prefix: string, errors: Array<string | null>): MailerLiteSyncResult | null {
  const failed = errors.filter((error): error is string => Boolean(error));
  return failed.length ? { status: "failed", error: `${prefix}: subscriber saved, but ${failed.join("; ")}` } : null;
}

/** The chosen state's group (made the first time) and every other state group. */
async function stateGroups(state: string): Promise<{ target: string; others: string[] }> {
  const all = toStateGroups(await listGroups());
  let target = all.find((group) => group.stateCode === state)?.groupId ?? null;
  if (!target) {
    const response = await fetch(`${apiBase()}/groups`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ name: stateGroupName(state) }),
    });
    const body = (await response.json().catch(() => null)) as { data?: { id?: unknown } } | null;
    if (!response.ok || body?.data?.id === undefined) throw new Error(`MailerLite group create failed: HTTP ${response.status}`);
    target = String(body.data.id);
  }
  return { target, others: all.filter((group) => group.groupId !== target).map((group) => group.groupId) };
}

/** Puts the subscriber in the national group when they have no state, and takes them out when they do. */
async function syncNationalGroup(id: string, inState: boolean, joined: Set<string> | null): Promise<string | null> {
  const national = await nationalGroupId();
  if (!national) return null;
  const isIn = joined ? joined.has(national) : null;
  if (inState && isIn !== false) return changeGroup(id, national, "DELETE");
  if (!inState && !isIn) return changeGroup(id, national, "POST");
  return null;
}

/** Upserts the subscriber (MailerLite's POST /subscribers is create-or-update). */
export async function syncLeadToMailerLite(input: MailerLiteLeadInput): Promise<MailerLiteSyncResult> {
  if (!isMailerLiteSyncEnabled()) {
    return { status: "disabled", reason: "MAILERLITE_SYNC_ENABLED is not true or MAILERLITE_API_KEY is missing." };
  }
  try {
    // A state group that can't be found or made shouldn't block the signup itself.
    const state = input.subscribed && input.state
      ? await stateGroups(input.state).catch(() => null)
      : null;
    const response = await mailerLiteFetch(process.env.MAILERLITE_SUBSCRIBERS_ENDPOINT || MAILERLITE_SUBSCRIBERS_ENDPOINT, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify(buildMailerLitePayload(input, state?.target ?? null)),
    });
    const body = (await response.json().catch(() => null)) as {
      data?: { id?: unknown; status?: unknown; groups?: Array<{ id?: unknown; name?: unknown }> };
      message?: unknown;
    } | null;
    if (!response.ok) {
      const message = typeof body?.message === "string" ? body.message : `HTTP ${response.status}`;
      return { status: "failed", error: `MailerLite sync failed: ${message}` };
    }
    const id = typeof body?.data?.id === "string" || typeof body?.data?.id === "number" ? String(body.data.id) : null;
    // MailerLite answers 200 even when it keeps the old status, so check what it stored.
    const stored = typeof body?.data?.status === "string" ? body.data.status : null;
    const wanted = input.subscribed ? "active" : "unsubscribed";
    if (stored && stored !== wanted) {
      return { status: "failed", error: `MailerLite kept this subscriber as "${stored}" instead of "${wanted}".` };
    }
    const groupErrors: Array<string | null> = [];
    // A reader belongs to the one state they picked last: leave every other state group.
    if (id && state) {
      // The upsert answers with the subscriber's groups; when it does, only those are touched.
      const joined = Array.isArray(body?.data?.groups)
        ? new Set(body.data.groups.map((group) => String(group.id)))
        : null;
      const leave = joined ? state.others.filter((groupId) => joined.has(groupId)) : state.others;
      groupErrors.push(...await Promise.all(leave.map((groupId) => changeGroup(id, groupId, "DELETE"))));
    }
    if (id && input.subscribed && Array.isArray(body?.data?.groups)) {
      const current = new Set(body.data.groups.map((group) => String(group.id)));
      groupErrors.push(...await applyLifecycleGroups(id, planLifecycleGroups(mailerLiteGroupForSource(input.source), current)));
    }
    // One marketing email a month: a reader with no state gets the national email (its own
    // group); a reader in a state group gets that state's edition instead.
    if (id && input.subscribed) {
      const joined = Array.isArray(body?.data?.groups) ? body.data.groups : null;
      const inState = Boolean(state) || Boolean(joined?.some((group) => String(group.name ?? "").startsWith(STATE_GROUP_PREFIX)));
      // Without the groups in the answer (and no state picked now) there's no telling; leave it.
      if (state || joined) {
        groupErrors.push(await syncNationalGroup(id, inState, joined ? new Set(joined.map((group) => String(group.id))) : null)
          .catch((error) => `national group lookup failed: ${error instanceof Error ? error.message : String(error)}`));
      }
    }
    return groupFailure("MailerLite sync", groupErrors) ?? { status: "synced", subscriberId: id };
  } catch (error) {
    return {
      status: "failed",
      error: error instanceof Error ? error.message : "MailerLite sync failed.",
    };
  }
}

/** Leaves the lower sequences, then joins the planned one; returns each change's error or null. */
async function applyLifecycleGroups(
  id: string,
  plan: { join: string | null; leave: string[] },
  timeoutMs?: number,
): Promise<Array<string | null>> {
  const errors = await Promise.all(plan.leave.map((groupId) => changeGroup(id, groupId, "DELETE", timeoutMs)));
  if (plan.join) errors.push(await changeGroup(id, plan.join, "POST", timeoutMs));
  return errors;
}

/**
 * A new Hamilton Pro customer joins the Pro customers group (its onboarding sequence) and
 * leaves every other lifecycle group, which also ends generic upgrade prompts. It never sets a
 * status: an address that unsubscribed stays unsubscribed.
 */
export async function syncProCustomerToMailerLite(email: string): Promise<MailerLiteSyncResult> {
  const pro = env("MAILERLITE_PRO_GROUP_ID");
  if (!isMailerLiteSyncEnabled() || !pro) {
    return { status: "disabled", reason: "MailerLite sync is off or MAILERLITE_PRO_GROUP_ID is unset." };
  }
  try {
    const response = await mailerLiteFetch(process.env.MAILERLITE_SUBSCRIBERS_ENDPOINT || MAILERLITE_SUBSCRIBERS_ENDPOINT, {
      method: "POST",
      headers: authHeaders(),
      // The monthly edition reads these fields to swap its report offer for a Hamilton line.
      body: JSON.stringify({ email, fields: PRO_MONTHLY_OFFER }),
      // Runs inside the Stripe webhook response; a slow MailerLite must not hold it.
    }, PRO_SYNC_TIMEOUT_MS);
    const body = (await response.json().catch(() => null)) as {
      data?: { id?: unknown; groups?: Array<{ id?: unknown }> };
      message?: unknown;
    } | null;
    if (!response.ok) {
      const message = typeof body?.message === "string" ? body.message : `HTTP ${response.status}`;
      return { status: "failed", error: `MailerLite Pro sync failed: ${message}` };
    }
    const id = typeof body?.data?.id === "string" || typeof body?.data?.id === "number" ? String(body.data.id) : null;
    if (!id) return { status: "failed", error: "MailerLite returned no subscriber id." };
    const current = new Set((body?.data?.groups ?? []).map((group) => String(group.id)));
    const errors = await applyLifecycleGroups(id, planLifecycleGroups(pro, current), PRO_SYNC_TIMEOUT_MS);
    return groupFailure("MailerLite Pro sync", errors) ?? { status: "synced", subscriberId: id };
  } catch (error) {
    return { status: "failed", error: error instanceof Error ? error.message : "MailerLite Pro sync failed." };
  }
}

/** The Pro offer fields cleared, so the monthly edition falls back to its free-reader wording. */
export const CLEARED_MONTHLY_OFFER: Record<string, null> = Object.fromEntries(
  Object.values(MONTHLY_OFFER_FIELDS).map((field) => [field, null]),
);

/**
 * A Pro customer whose subscription ended leaves the Pro customers group and loses the Pro
 * offer fields. Gated like the Pro sync. Only an address MailerLite already holds is touched:
 * it is looked up, never created, and its status is never set.
 */
export async function removeProCustomerFromMailerLite(email: string): Promise<MailerLiteSyncResult> {
  const pro = env("MAILERLITE_PRO_GROUP_ID");
  if (!isMailerLiteSyncEnabled() || !pro) {
    return { status: "disabled", reason: "MailerLite sync is off or MAILERLITE_PRO_GROUP_ID is unset." };
  }
  try {
    const found = await mailerLiteFetch(`${apiBase()}/subscribers/${encodeURIComponent(email)}`, { method: "GET", headers: authHeaders() }, PRO_SYNC_TIMEOUT_MS);
    // Not in MailerLite at all: there is nothing to take away.
    if (found.status === 404) return { status: "synced", subscriberId: null };
    const body = (await found.json().catch(() => null)) as { data?: { id?: unknown }; message?: unknown } | null;
    if (!found.ok) {
      const message = typeof body?.message === "string" ? body.message : `HTTP ${found.status}`;
      return { status: "failed", error: `MailerLite Pro removal failed: ${message}` };
    }
    const id = typeof body?.data?.id === "string" || typeof body?.data?.id === "number" ? String(body.data.id) : null;
    if (!id) return { status: "failed", error: "MailerLite returned no subscriber id." };
    const cleared = await mailerLiteFetch(`${apiBase()}/subscribers/${id}`, {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({ fields: CLEARED_MONTHLY_OFFER }),
    }, PRO_SYNC_TIMEOUT_MS);
    const errors = [
      cleared.ok ? null : `clearing the Pro offer fields failed: HTTP ${cleared.status}`,
      await changeGroup(id, pro, "DELETE", PRO_SYNC_TIMEOUT_MS),
    ];
    return groupFailure("MailerLite Pro removal", errors) ?? { status: "synced", subscriberId: id };
  } catch (error) {
    return { status: "failed", error: error instanceof Error ? error.message : "MailerLite Pro removal failed." };
  }
}
