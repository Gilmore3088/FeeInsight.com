import { NextResponse } from "next/server";
import { withApiRoutePolicy } from "@/lib/api-hardening/route-wrapper";
import { recordEmailEvent } from "@/lib/data-store/email-send-log";
import { sql } from "@/lib/data-store/connection";
import { addressesToSuppress, parseResendEvent, resendWebhookSecret, verifySvixSignature } from "@/lib/email/resend-webhook";
import { syncLeadToMailerLite } from "@/lib/email/mailerlite";
import { reportMailerLiteSync } from "@/lib/leads/lead-alerts";

/**
 * Resend → email_send_log: the latest delivery event (delivered, bounced, ...) per sent email.
 * A hard bounce or spam complaint also unsubscribes the address in `leads`, as the MailerLite
 * webhook does, and marks it unsubscribed in MailerLite so the monthly edition skips it too.
 */
async function handlePOST(request: Request) {
  const secret = resendWebhookSecret();
  if (!secret) return NextResponse.json({ error: "RESEND_WEBHOOK_SECRET is not set" }, { status: 503 });
  const body = await request.text();
  const signed = verifySvixSignature(body, {
    id: request.headers.get("svix-id"),
    timestamp: request.headers.get("svix-timestamp"),
    signature: request.headers.get("svix-signature"),
  }, secret);
  if (!signed) return NextResponse.json({ error: "Invalid signature" }, { status: 401 });

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const event = parseResendEvent(payload);
  if (!event) return NextResponse.json({ received: true, updated: 0 });

  const updated = await recordEmailEvent(event.providerId, event.type, event.at);
  if (updated === 0) {
    // A send from before the log existed, or one already stamped with a newer event.
    console.warn("[webhooks/resend] no log row updated", { type: event.type, providerId: event.providerId });
  }
  const suppress = addressesToSuppress(event);
  let suppressed = 0;
  if (suppress.length) {
    const rows = await sql<{ email: string }[]>`
      UPDATE leads SET email_unsubscribed_at = COALESCE(email_unsubscribed_at, now())
      WHERE lower(email) = ANY(${suppress})
      RETURNING lower(email) AS email`;
    suppressed = rows.length;
    // Only an address we hold as a lead is pushed to MailerLite; others were never synced.
    for (const email of new Set(rows.map((row) => row.email))) {
      const sync = await syncLeadToMailerLite({ email, subscribed: false });
      await reportMailerLiteSync(`webhooks/resend ${event.type}`, email, sync, "unsubscribe");
    }
  }
  return NextResponse.json({ received: true, updated, suppressed });
}

export const POST = withApiRoutePolicy("api.webhooks.resend", "POST", handlePOST);
