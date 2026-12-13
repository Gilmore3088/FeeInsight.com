/**
 * Minimal Resend transport shared by transactional senders. Plain fetch, no SDK.
 * Every sender returns a discriminated result and never throws into request paths.
 */
import { EMAIL_SENDER_NAME } from "@/lib/constants";
import { emailSendLogConfigured, insertEmailSendLog } from "@/lib/data-store/email-send-log";

export type EmailDeliveryResult =
  | { status: "sent"; providerId: string | null }
  | { status: "not_configured"; reason: string }
  | { status: "failed"; error: string };

export type EmailDeliveryStatus = EmailDeliveryResult["status"];

const RESEND_EMAIL_ENDPOINT = "https://api.resend.com/emails";

export interface ResendMessage {
  from: string;
  to: string;
  /** Copied recipients; left out of the request when empty. */
  cc?: string[];
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  idempotencyKey?: string;
  /** Extra message headers, e.g. List-Unsubscribe for subscription mail. */
  headers?: Record<string, string>;
}

export function getResendApiKey() {
  return (process.env.RESEND_API_KEY || "").trim();
}

/** Generic transactional From address; specific senders layer their own env var on top. */
export function getTransactionalFromAddress() {
  return (process.env.TRANSACTIONAL_EMAIL_FROM || process.env.EMAIL_FROM || "").trim();
}

/** The senders that go quiet (not_configured) while no transactional From address is set. */
export const TRANSACTIONAL_EMAIL_SENDERS = ["fee-change alerts", "Pro Monday digest", "daily brief", "Sunday maintenance report"] as const;

/**
 * Which transactional From address is in use, where it came from and its domain, for
 * /api/admin/email-check. Without one, the senders above send nothing.
 */
export function describeTransactionalEmailConfig(): {
  from: string | null;
  fromSource: "TRANSACTIONAL_EMAIL_FROM" | "EMAIL_FROM" | null;
  fromDomain: string | null;
} {
  const own = (process.env.TRANSACTIONAL_EMAIL_FROM || "").trim();
  const from = getTransactionalFromAddress() || null;
  const fromSource = own ? "TRANSACTIONAL_EMAIL_FROM" : from ? "EMAIL_FROM" : null;
  const fromDomain = from ? /@([^>\s]+)>?\s*$/.exec(from)?.[1]?.toLowerCase() ?? null : null;
  return { from, fromSource, fromDomain };
}

/**
 * Every message goes out as "Fee Insight <address>", whatever display name (or none) the
 * From env var carries, so readers see one sender name across transactional and marketing mail.
 */
export function withSenderName(from: string): string {
  const address = (/<([^<>]+)>/.exec(from)?.[1] ?? from).trim();
  return address ? `${EMAIL_SENDER_NAME} <${address}>` : from;
}

export function escapeHtml(value: string | null | undefined) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function parseProviderResponse(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const body = (await response.json()) as unknown;
    return body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function providerErrorMessage(payload: Record<string, unknown> | null, fallback: string) {
  if (!payload) return fallback;
  const direct = payload.message || payload.error;
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  if (direct && typeof direct === "object" && "message" in direct) {
    const nested = (direct as { message?: unknown }).message;
    if (typeof nested === "string" && nested.trim()) return nested.trim();
  }
  return fallback;
}

/** "the password reset email" -> "password reset email": the sender's name in the log. */
export function sendLogLabel(failureLabel: string) {
  return failureLabel.replace(/^the\s+/i, "").trim() || "email";
}

/**
 * Records one attempt in `email_send_log`. Best effort: a failed write is logged and never
 * changes the send result or throws; without a database (tests, some previews) it does nothing.
 */
export async function logEmailSend(message: ResendMessage, failureLabel: string, result: EmailDeliveryResult) {
  if (!emailSendLogConfigured()) return;
  try {
    await insertEmailSendLog({
      label: sendLogLabel(failureLabel),
      recipient: message.to,
      subject: message.subject,
      status: result.status,
      providerId: result.status === "sent" ? result.providerId : null,
      error: result.status === "failed" ? result.error : result.status === "not_configured" ? result.reason : null,
    });
  } catch (error) {
    console.error("[email] could not record the send in email_send_log", error);
  }
}

/**
 * Sends one message through Resend and records the outcome in `email_send_log`. Callers
 * are responsible for the not_configured checks on their own From address; this only
 * guards the API key.
 */
export async function sendResendEmail(
  message: ResendMessage,
  failureLabel = "the email",
): Promise<EmailDeliveryResult> {
  const result = await deliverThroughResend(message, failureLabel);
  await logEmailSend(message, failureLabel, result);
  return result;
}

async function deliverThroughResend(message: ResendMessage, failureLabel: string): Promise<EmailDeliveryResult> {
  const apiKey = getResendApiKey();
  if (!apiKey) {
    return { status: "not_configured", reason: "RESEND_API_KEY is not configured." };
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
  if (message.idempotencyKey) headers["Idempotency-Key"] = message.idempotencyKey;

  const body: Record<string, unknown> = {
    from: withSenderName(message.from),
    to: message.to,
    subject: message.subject,
    html: message.html,
    text: message.text,
  };
  if (message.cc && message.cc.length > 0) body.cc = message.cc;
  if (message.replyTo) body.reply_to = message.replyTo;
  if (message.headers && Object.keys(message.headers).length > 0) body.headers = message.headers;

  try {
    const response = await fetch(process.env.RESEND_EMAIL_ENDPOINT || RESEND_EMAIL_ENDPOINT, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });

    const payload = await parseProviderResponse(response);
    if (!response.ok) {
      return {
        status: "failed",
        error: providerErrorMessage(
          payload,
          `Resend returned HTTP ${response.status} while sending ${failureLabel}.`,
        ),
      };
    }

    const providerId = typeof payload?.id === "string" ? payload.id : null;
    return { status: "sent", providerId };
  } catch (error) {
    return {
      status: "failed",
      error: error instanceof Error ? error.message : `Sending ${failureLabel} failed.`,
    };
  }
}
