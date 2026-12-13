/**
 * Alerts that keep a lead from going quiet: an email to the CONTACT_EMAIL inbox when a
 * lead's emails fail, and when a request passes its due time without an answer. Each
 * alerted lead moves to a status that says what is owed, so it is alerted once.
 */
import { CONTACT_EMAIL } from "@/lib/constants";
import { sql } from "@/lib/data-store/connection";
import {
  adminLeadsUrl,
  getLeadNotificationFromAddress,
  renderLeadEmailHtml,
  renderLeadEmailText,
  type LeadEmailContent,
  type LeadNotificationOutcome,
  type SkippedEmail,
} from "@/lib/email/lead-notification";
import { sendResendEmail, type EmailDeliveryResult } from "@/lib/email/resend";
import type { MailerLiteSyncResult } from "@/lib/email/mailerlite";
import { LEAD_RESPONSE_HOURS, isLeadOverdue, isTestLead } from "./lead-status";

function failureReason(result: EmailDeliveryResult | SkippedEmail): string | null {
  if (result.status === "not_configured") return result.reason;
  if (result.status === "failed") return result.error;
  return null;
}

export async function sendLeadAlert(content: LeadEmailContent): Promise<EmailDeliveryResult> {
  return sendResendEmail(
    {
      from: getLeadNotificationFromAddress(),
      to: CONTACT_EMAIL,
      subject: content.subject,
      html: renderLeadEmailHtml(content),
      text: renderLeadEmailText(content),
    },
    "the lead alert",
  );
}

/**
 * Makes a MailerLite sync's outcome visible. "disabled" is logged (so a switched-off sync shows
 * in the logs instead of nothing); "failed", already retried inside the sync, is logged and
 * emailed to the CONTACT_EMAIL inbox with the address, so the reader can be added by hand.
 * The alert itself lands in email_send_log ("lead alert"). Never throws.
 */
export async function reportMailerLiteSync(
  where: string,
  email: string,
  result: MailerLiteSyncResult | null,
  what = "sync",
): Promise<void> {
  if (!result || result.status === "synced") return;
  if (result.status === "disabled") {
    console.warn("[mailerlite] sync skipped", { where, what, reason: result.reason });
    return;
  }
  console.error("[mailerlite] sync failed", { where, what, error: result.error });
  try {
    await sendLeadAlert({
      subject: `MailerLite ${what} failed: ${email}`,
      lines: [
        `The MailerLite ${what} for ${email} (${where}) failed after retries, so MailerLite does not match the site.`,
        "",
        `Reason: ${result.error}`,
        "",
        "Fix it in MailerLite by hand; nothing retries it later.",
      ],
      cta: { label: "Open leads", href: adminLeadsUrl() },
    });
  } catch (error) {
    console.error("[mailerlite] failure alert not sent", { where, error: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * After a lead's emails were attempted. When the requester's confirmation failed but the
 * internal notification went out, James gets a second, plain alert at once. When the
 * internal notification failed, the lead is marked email_failed so the hourly lead watch
 * alerts on it (and the admin row turns red) even if nothing could be emailed now.
 */
export async function handleLeadDeliveryOutcome(
  lead: { id?: number | null; email: string; name: string; source: string },
  outcome: LeadNotificationOutcome,
): Promise<void> {
  const notificationFailure = failureReason(outcome.notification);
  const confirmationFailure = failureReason(outcome.confirmation);
  if (!notificationFailure && !confirmationFailure) return;

  if (notificationFailure) {
    await setDeliveryStatus(lead, "email_failed");
    return;
  }

  const alert = await sendLeadAlert({
    subject: `Confirmation email failed: ${lead.email}`,
    lines: [
      `${lead.name} (${lead.email}) sent a ${lead.source} request, but their confirmation email did not go out.`,
      "",
      `Reason: ${confirmationFailure}`,
      "",
      "Reply to them directly; the request is saved in admin.",
    ],
    cta: { label: "Open leads", href: adminLeadsUrl() },
  });
  await setDeliveryStatus(lead, alert.status === "sent" ? "needs_reply" : "email_failed");
}

/** Marks the submission's own row when known, so an earlier answered request keeps its status. */
async function setDeliveryStatus(lead: { id?: number | null; email: string }, status: string) {
  if (lead.id != null) {
    await sql`UPDATE leads SET status = ${status} WHERE id = ${lead.id}`;
    return;
  }
  // No row id: mark only the newest row for this email, never earlier (possibly answered) ones.
  await sql`
    UPDATE leads SET status = ${status}
    WHERE id = (SELECT id FROM leads WHERE lower(email) = lower(${lead.email}) ORDER BY created_at DESC, id DESC LIMIT 1)`;
}

export interface LeadWatchLead {
  id: number;
  name: string;
  email: string;
  company: string | null;
  source: string | null;
  status: string;
  created_at: string;
}

export interface LeadWatchResult {
  overdue: LeadWatchLead[];
  emailFailed: LeadWatchLead[];
  alert: EmailDeliveryResult["status"] | "none";
  alertReason: string | null;
  dryRun: boolean;
}

const REQUEST_SOURCE_SQL = "^(report|report_order|enterprise|contact(_[a-z0-9-]+)?)$";

function describe(lead: LeadWatchLead): string {
  const who = lead.company ? `${lead.name}, ${lead.company}` : lead.name;
  return `- ${who} <${lead.email}>: ${lead.source ?? "unknown source"}, received ${lead.created_at.slice(0, 16).replace("T", " ")} UTC`;
}

export function leadWatchAlert(overdue: LeadWatchLead[], emailFailed: LeadWatchLead[]): LeadEmailContent | null {
  if (overdue.length === 0 && emailFailed.length === 0) return null;
  const lines: string[] = [];
  if (emailFailed.length > 0) {
    lines.push(`${emailFailed.length} lead${emailFailed.length === 1 ? "" : "s"} whose emails failed; they have not heard from us:`, ...emailFailed.map(describe), "");
  }
  if (overdue.length > 0) {
    lines.push(
      `${overdue.length} request${overdue.length === 1 ? "" : "s"} unanswered past the one-business-day reply time:`,
      ...overdue.map(describe),
      "",
    );
  }
  lines.push("Set each one's status in admin once it is answered.");
  const count = overdue.length + emailFailed.length;
  return {
    subject: `${count} lead${count === 1 ? "" : "s"} waiting on a reply`,
    lines,
    cta: { label: "Open leads", href: adminLeadsUrl() },
  };
}

/**
 * Hourly: alert on requests past their due time and on leads whose emails failed, then
 * move them to overdue / needs_reply so the next run does not alert on them again.
 * Statuses only move when the alert email was sent.
 */
export async function runLeadWatch(options: { dryRun?: boolean } = {}): Promise<LeadWatchResult> {
  const dryRun = Boolean(options.dryRun);
  const rows = await sql<(LeadWatchLead & { created_at: string | Date; kind: string })[]>`
    SELECT id, name, email, company, source, status, created_at,
           CASE WHEN status = 'email_failed' THEN 'email_failed' ELSE 'overdue' END AS kind
    FROM leads
    WHERE status = 'email_failed'
       OR (status IN ('new', 'in_progress')
           AND created_at <= now() - make_interval(hours => ${LEAD_RESPONSE_HOURS})
           AND EXISTS (
             SELECT 1 FROM unnest(string_to_array(COALESCE(source, ''), ',')) AS part
             WHERE trim(part) ~ ${REQUEST_SOURCE_SQL}))
    ORDER BY created_at
    LIMIT 200`;
  const leads = rows.map((row) => ({
    lead: {
      id: Number(row.id),
      name: String(row.name),
      email: String(row.email),
      company: row.company ? String(row.company) : null,
      source: row.source ? String(row.source) : null,
      status: String(row.status),
      created_at: new Date(row.created_at).toISOString(),
    },
    kind: row.kind,
  }));
  // SQL finds requests older than 24 hours; the business-day clock (weekends skipped) decides.
  // A test request (James's own address, or "test" in the name) owes nobody a reply.
  const real = leads.filter((l) => !isTestLead(l.lead));
  const overdue = real.filter((l) => l.kind === "overdue" && isLeadOverdue(l.lead)).map((l) => l.lead);
  const emailFailed = real.filter((l) => l.kind === "email_failed").map((l) => l.lead);
  const content = leadWatchAlert(overdue, emailFailed);
  if (!content || dryRun) {
    return { overdue, emailFailed, alert: "none", alertReason: dryRun && content ? "dry run" : null, dryRun };
  }

  const result = await sendLeadAlert(content);
  if (result.status === "sent") {
    const overdueIds = overdue.map((l) => l.id);
    const failedIds = emailFailed.map((l) => l.id);
    if (overdueIds.length > 0) await sql`UPDATE leads SET status = 'overdue' WHERE id = ANY(${overdueIds})`;
    if (failedIds.length > 0) await sql`UPDATE leads SET status = 'needs_reply' WHERE id = ANY(${failedIds})`;
  }
  return { overdue, emailFailed, alert: result.status, alertReason: failureReason(result), dryRun };
}

export function summarizeLeadWatch(result: LeadWatchResult): string {
  const owed = result.overdue.length + result.emailFailed.length;
  if (owed === 0) return "No lead is waiting on a reply.";
  const parts = [`${result.overdue.length} overdue`, `${result.emailFailed.length} with failed emails`].join(", ");
  if (result.dryRun) return `Dry run: ${parts}; no alert sent.`;
  return result.alert === "sent" ? `Alerted James: ${parts}.` : `Could not alert James (${result.alertReason ?? result.alert}): ${parts}.`;
}
