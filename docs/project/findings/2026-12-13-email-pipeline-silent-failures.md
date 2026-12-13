# 2026-12-13: Email pipeline failures were silent, and several promises in it weren't kept

Under Foundation #1048.

**What happened:** an audit of the lead email path found that a failed MailerLite sync was only
written to the console and never retried; a group join that failed still reported "synced"; a
Pro customer's MailerLite sync ran after the Stripe event was recorded, so Stripe's redelivery
could never redo it; a cancelled Pro customer stayed in the Pro group with the Hamilton offer
line; Resend hard bounces and complaints were stamped on `email_send_log` but never stopped
mail; confirm links said "invalid or has expired" but never expired; a confirmed reader got a
new "Confirm your email" on every signup; report downloads through the email gate were stored
but never asked to opt in; and `/api/admin/email-check` never checked the From address that
alerts, the Pro digest and the daily brief send from.
**Cause:** each step treated the provider call as best effort and stopped at a log line, and
nothing compared what the site recorded with what MailerLite held.
**Fix:** one PR: bounded retries in the MailerLite helper and honest results for group changes;
failures logged and emailed to the inbox as a lead alert; cancelled Pro customers removed from
the Pro group with their offer fields cleared; hard bounces and complaints unsubscribe the lead
(and in MailerLite); confirm links carry an issue time and expire after 30 days (older links and
every unsubscribe link keep working); confirmed readers are not asked again; report downloads
get the double opt-in and join the report sequence on confirm; email-check reports
`TRANSACTIONAL_EMAIL_FROM`.
**Lesson:** a call to an email provider that can fail needs a retry, a visible failure and an
honest result; a log line nobody reads is not a record.
**Guard:** `src/lib/email/mailerlite.test.ts`, `src/lib/leads/lead-alerts.test.ts`,
`src/lib/email/subscription-token.test.ts`.
