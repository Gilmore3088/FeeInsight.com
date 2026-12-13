import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Resend webhooks (delivered, bounced, complained, opened, ...) stamp the latest delivery
 * event on our own `email_send_log` row. Resend signs with Svix: headers `svix-id`,
 * `svix-timestamp` (unix seconds) and `svix-signature` (space-separated "v1,<base64>"
 * entries); the signature is base64 HMAC-SHA256 of `${id}.${timestamp}.${body}` keyed by
 * the base64 part of the "whsec_" secret.
 */

/** How far a delivery's timestamp may be from now before it is refused as a replay. */
export const SVIX_TOLERANCE_SECONDS = 5 * 60;

export function resendWebhookSecret(): string | null {
  return (process.env.RESEND_WEBHOOK_SECRET || "").trim() || null;
}

export interface SvixHeaders {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
}

export function verifySvixSignature(body: string, headers: SvixHeaders, secret: string, now: Date = new Date()): boolean {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature) return false;
  if (!/^\d+$/.test(timestamp)) return false;
  const sentAt = Number(timestamp);
  if (Math.abs(now.getTime() / 1000 - sentAt) > SVIX_TOLERANCE_SECONDS) return false;

  const key = Buffer.from(secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret, "base64");
  if (key.length === 0) return false;
  const expected = Buffer.from(createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64"));

  return signature.split(" ").some((entry) => {
    const [version, value] = entry.split(",", 2);
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

export interface ResendEmailEvent {
  type: string;
  providerId: string;
  at: Date;
  /** The message's `to` addresses, lower-cased. */
  recipients: string[];
  /** email.bounced only: Resend's bounce type ("Permanent", "Transient", "Undetermined"), when given. */
  bounceType: string | null;
}

/** The event to record, or null when the payload is not an `email.*` event with an email id. */
export function parseResendEvent(payload: unknown): ResendEmailEvent | null {
  const root = (payload ?? {}) as Record<string, unknown>;
  const type = typeof root.type === "string" ? root.type : "";
  if (!type.startsWith("email.")) return null;
  const data = (root.data ?? {}) as Record<string, unknown>;
  const providerId = typeof data.email_id === "string" ? data.email_id.trim() : "";
  if (!providerId) return null;
  const at = new Date(String(root.created_at ?? ""));
  const to = Array.isArray(data.to) ? data.to : typeof data.to === "string" ? [data.to] : [];
  const recipients = to.filter((value): value is string => typeof value === "string" && value.includes("@")).map((value) => value.trim().toLowerCase());
  const bounce = (data.bounce ?? {}) as Record<string, unknown>;
  const bounceType = typeof bounce.type === "string" && bounce.type.trim() ? bounce.type.trim() : null;
  return { type, providerId, at: Number.isNaN(at.getTime()) ? new Date() : at, recipients, bounceType };
}

/**
 * The addresses to stop mailing after this event: the recipient of a spam complaint or a
 * permanent (hard) bounce. A transient or undetermined bounce, or one with no type, suppresses
 * nothing; it may deliver next time. Only a single-recipient message is acted on, because a
 * bounce on a message to several people doesn't say which address failed.
 */
export function addressesToSuppress(event: ResendEmailEvent): string[] {
  const hard = event.type === "email.complained"
    || (event.type === "email.bounced" && event.bounceType?.toLowerCase() === "permanent");
  return hard && event.recipients.length === 1 ? event.recipients : [];
}
