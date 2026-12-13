/**
 * Signed, stateless links for email confirmation (double opt-in) and unsubscribe.
 * The token is an HMAC of `action:email`, so a link only works for the address it
 * was sent to and cannot be forged or replayed against another address.
 *
 * Confirm tokens carry the time they were issued (`<base36 seconds>.<hmac>`, the HMAC also
 * covering that time) and stop working CONFIRM_TOKEN_MAX_AGE_MS later. Confirm tokens sent
 * before this format (a bare HMAC) keep working, so links already in inboxes don't break.
 * Unsubscribe tokens never expire: an unsubscribe link must keep working.
 */
import { createHmac, timingSafeEqual } from "crypto";
import { SITE_URL } from "@/lib/constants";

export type SubscriptionAction = "confirm" | "unsubscribe";

import {
  EMAIL_PREFERENCES_PATH,
  FEE_ALERT_UNSUBSCRIBE_ACTION,
  FEE_ALERT_UNSUBSCRIBE_API_PATH,
  PRO_DIGEST_UNSUBSCRIBE_ACTION,
  SUBSCRIPTION_API_PATH,
} from "./subscription-paths";

export {
  EMAIL_PREFERENCES_PATH,
  FEE_ALERT_UNSUBSCRIBE_ACTION,
  FEE_ALERT_UNSUBSCRIBE_API_PATH,
  PRO_DIGEST_UNSUBSCRIBE_ACTION,
  SUBSCRIPTION_API_PATH,
};

/** Account-level stop links: each signs its own action with the user id and address. */
export type AccountUnsubscribeAction = typeof FEE_ALERT_UNSUBSCRIBE_ACTION | typeof PRO_DIGEST_UNSUBSCRIBE_ACTION;

export function isAccountUnsubscribeAction(value: unknown): value is AccountUnsubscribeAction {
  return value === FEE_ALERT_UNSUBSCRIBE_ACTION || value === PRO_DIGEST_UNSUBSCRIBE_ACTION;
}

export function isSubscriptionAction(value: unknown): value is SubscriptionAction {
  return value === "confirm" || value === "unsubscribe";
}

/** Dedicated secret first; the session cookie secret keeps links working without new config. */
export function getSubscriptionTokenSecret() {
  return (process.env.LEAD_EMAIL_TOKEN_SECRET || process.env.BFI_COOKIE_SECRET || "").trim();
}

export function normalizeSubscriptionEmail(email: string) {
  return email.trim().toLowerCase();
}

function sign(action: string, subject: string, secret: string) {
  return createHmac("sha256", secret).update(`${action}:${subject}`).digest("base64url");
}

function safeEqual(expected: string, token: string) {
  const a = Buffer.from(expected);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** How long a confirm link works after it was sent. */
export const CONFIRM_TOKEN_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** A token stamped slightly in the future (another server's clock) still counts. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

export function signSubscriptionToken(action: SubscriptionAction, email: string, secret: string, issuedAt: Date = new Date()) {
  const normalized = normalizeSubscriptionEmail(email);
  if (action !== "confirm") return sign(action, normalized, secret);
  const stamp = Math.floor(issuedAt.getTime() / 1000).toString(36);
  return `${stamp}.${sign(action, `${normalized}:${stamp}`, secret)}`;
}

export function verifySubscriptionToken(
  action: SubscriptionAction,
  email: string,
  token: string,
  secret: string,
  now: Date = new Date(),
): boolean {
  if (!secret || !token) return false;
  const normalized = normalizeSubscriptionEmail(email);
  // base64url never contains ".", so a dotted token is the stamped confirm format.
  if (action === "confirm" && token.includes(".")) {
    const [stamp, mac, ...rest] = token.split(".");
    if (rest.length > 0 || !mac || !/^[0-9a-z]{1,10}$/.test(stamp)) return false;
    if (!safeEqual(sign(action, `${normalized}:${stamp}`, secret), mac)) return false;
    const age = now.getTime() - parseInt(stamp, 36) * 1000;
    return age >= -CLOCK_SKEW_MS && age <= CONFIRM_TOKEN_MAX_AGE_MS;
  }
  // Unsubscribe links, and confirm links sent before confirm tokens carried a time.
  return safeEqual(sign(action, normalized, secret), token);
}

/**
 * Fee-change alerts belong to an account, not a lead, so their unsubscribe link signs the
 * user id together with the address. The action is deliberately not a SubscriptionAction:
 * /api/leads/subscription rejects it, and /api/alerts/unsubscribe accepts only it.
 */

function feeAlertSubject(userId: number, email: string) {
  return `${userId}:${normalizeSubscriptionEmail(email)}`;
}

export function signFeeAlertUnsubscribeToken(
  userId: number,
  email: string,
  secret: string,
  action: AccountUnsubscribeAction = FEE_ALERT_UNSUBSCRIBE_ACTION,
) {
  return sign(action, feeAlertSubject(userId, email), secret);
}

export function verifyFeeAlertUnsubscribeToken(
  userId: number,
  email: string,
  token: string,
  secret: string,
  action: AccountUnsubscribeAction = FEE_ALERT_UNSUBSCRIBE_ACTION,
): boolean {
  if (!secret || !token || !Number.isInteger(userId) || userId <= 0) return false;
  return safeEqual(signFeeAlertUnsubscribeToken(userId, email, secret, action), token);
}

/** The page link (a button, so prefetching scanners change nothing) and the RFC 8058 target. */
export function feeAlertUnsubscribeUrls(
  userId: number,
  email: string,
  secret: string,
  action: AccountUnsubscribeAction = FEE_ALERT_UNSUBSCRIBE_ACTION,
): { page: string; oneClick: string } {
  const query = new URLSearchParams({
    action,
    uid: String(userId),
    email: normalizeSubscriptionEmail(email),
    token: signFeeAlertUnsubscribeToken(userId, email, secret, action),
  }).toString();
  return {
    page: `${siteBase()}${EMAIL_PREFERENCES_PATH}?${query}`,
    oneClick: `${siteBase()}${FEE_ALERT_UNSUBSCRIBE_API_PATH}?${query}`,
  };
}

function siteBase() {
  return SITE_URL.replace(/\/$/, "");
}

function linkQuery(action: SubscriptionAction, email: string, secret: string) {
  return new URLSearchParams({
    action,
    email: normalizeSubscriptionEmail(email),
    token: signSubscriptionToken(action, email, secret),
  }).toString();
}

/** Human-facing page: shows a button, so mail scanners that prefetch GETs change nothing. */
export function subscriptionPageUrl(action: SubscriptionAction, email: string, secret: string) {
  return `${siteBase()}${EMAIL_PREFERENCES_PATH}?${linkQuery(action, email, secret)}`;
}

/** RFC 8058 one-click target for the List-Unsubscribe header (mail clients POST here). */
export function oneClickUnsubscribeUrl(email: string, secret: string) {
  return `${siteBase()}${SUBSCRIPTION_API_PATH}?${linkQuery("unsubscribe", email, secret)}`;
}

/**
 * The "known reader" cookie, set when someone confirms their address. It carries the
 * address and an HMAC of it, so a free report form can skip asking for the email again.
 * Server-only (httpOnly): the browser can't read it, and /api/leads/reader checks it.
 */
export const READER_COOKIE = "fi_reader";
export const READER_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;
const READER_ACTION = "reader";

export function signReaderCookie(email: string, secret: string): string {
  const normalized = normalizeSubscriptionEmail(email);
  return `${Buffer.from(normalized).toString("base64url")}.${sign(READER_ACTION, normalized, secret)}`;
}

/** The confirmed address in a reader cookie, or null when it is missing, malformed or forged. */
export function readReaderCookie(value: string | null | undefined, secret: string): string | null {
  if (!value || !secret) return null;
  const [encoded, token] = value.split(".");
  if (!encoded || !token) return null;
  const email = normalizeSubscriptionEmail(Buffer.from(encoded, "base64url").toString("utf8"));
  if (!email.includes("@")) return null;
  return safeEqual(sign(READER_ACTION, email, secret), token) ? email : null;
}
