import { describe, expect, it } from "vitest";
import { CONFIRM_TOKEN_MAX_AGE_MS, signSubscriptionToken, verifySubscriptionToken } from "./subscription-token";
import { createHmac } from "crypto";

const SECRET = "test-secret";
const SENT = new Date("2026-12-01T12:00:00Z");
const later = (ms: number) => new Date(SENT.getTime() + ms);
/** A confirm token as sent before they carried a time: a bare HMAC of `confirm:email`. */
const legacy = (action: string, email: string) => createHmac("sha256", SECRET).update(`${action}:${email}`).digest("base64url");

describe("subscription tokens", () => {
  it("lets a confirm link work for 30 days, then not", () => {
    const token = signSubscriptionToken("confirm", "VP@bank.example", SECRET, SENT);
    expect(token).toContain(".");
    expect(verifySubscriptionToken("confirm", "vp@bank.example", token, SECRET, later(0))).toBe(true);
    expect(verifySubscriptionToken("confirm", "vp@bank.example", token, SECRET, later(CONFIRM_TOKEN_MAX_AGE_MS - 1000))).toBe(true);
    expect(verifySubscriptionToken("confirm", "vp@bank.example", token, SECRET, later(CONFIRM_TOKEN_MAX_AGE_MS + 1000))).toBe(false);
  });

  it("keeps confirm links sent before tokens carried a time working", () => {
    const token = legacy("confirm", "vp@bank.example");
    expect(verifySubscriptionToken("confirm", "vp@bank.example", token, SECRET, later(10 * CONFIRM_TOKEN_MAX_AGE_MS))).toBe(true);
  });

  it("never expires an unsubscribe link, old or new", () => {
    const token = signSubscriptionToken("unsubscribe", "vp@bank.example", SECRET, SENT);
    expect(token).toBe(legacy("unsubscribe", "vp@bank.example"));
    expect(verifySubscriptionToken("unsubscribe", "vp@bank.example", token, SECRET, later(100 * CONFIRM_TOKEN_MAX_AGE_MS))).toBe(true);
  });

  it("rejects a changed time, another address, another action or a future stamp", () => {
    const token = signSubscriptionToken("confirm", "vp@bank.example", SECRET, SENT);
    const [, mac] = token.split(".");
    const restamped = `${Math.floor(later(CONFIRM_TOKEN_MAX_AGE_MS).getTime() / 1000).toString(36)}.${mac}`;
    expect(verifySubscriptionToken("confirm", "vp@bank.example", restamped, SECRET, later(CONFIRM_TOKEN_MAX_AGE_MS + 1000))).toBe(false);
    expect(verifySubscriptionToken("confirm", "ceo@bank.example", token, SECRET, SENT)).toBe(false);
    expect(verifySubscriptionToken("unsubscribe", "vp@bank.example", token, SECRET, SENT)).toBe(false);
    expect(verifySubscriptionToken("confirm", "vp@bank.example", token, SECRET, later(-60 * 60 * 1000))).toBe(false);
    expect(verifySubscriptionToken("confirm", "vp@bank.example", `${token}.x`, SECRET, SENT)).toBe(false);
    expect(verifySubscriptionToken("confirm", "vp@bank.example", token, "", SENT)).toBe(false);
  });
});
