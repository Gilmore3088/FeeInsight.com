import type Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { listSubscriptions, retrievePaymentIntent, retrieveCustomer, listSessions, listInvoicePayments } = vi.hoisted(() => ({
  listSubscriptions: vi.fn(), retrievePaymentIntent: vi.fn(), retrieveCustomer: vi.fn(), listSessions: vi.fn(), listInvoicePayments: vi.fn(),
}));
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({
    subscriptions: { list: listSubscriptions },
    paymentIntents: { retrieve: retrievePaymentIntent },
    customers: { retrieve: retrieveCustomer },
    checkout: { sessions: { list: listSessions } },
    invoicePayments: { list: listInvoicePayments },
  }),
}));

import { applyStripeEvent, mapStripeStatus, recordStripeEvent } from "./stripe-webhook";

const tx = vi.fn();
const issued = () => tx.mock.calls.map((call) => (call[0] as TemplateStringsArray).join("?").replace(/\s+/g, " ").trim());
const updates = () => issued().filter((query) => query.includes("SET subscription_status"));
function event(type: string, object: Record<string, unknown>): Stripe.Event {
  return { id: "evt_1", type, data: { object } } as unknown as Stripe.Event;
}
const subscriptionInvoice = { customer: "cus_1", parent: { type: "subscription_details", subscription_details: { subscription: "sub_1" } } };
const live = (status: string) => ({ data: [{ id: "sub_current", status }], has_more: false });
let linked: { id: number | string; email: string; display_name: string | null } | null = null;

describe("mapStripeStatus", () => {
  it.each([
    ["active", "active"], ["trialing", "active"], ["past_due", "past_due"],
    ["unpaid", "past_due"], ["paused", "past_due"], ["canceled", "canceled"],
    ["incomplete_expired", "canceled"], ["incomplete", "none"],
  ])("%s -> %s", (input, expected) => expect(mapStripeStatus(input)).toBe(expected));
});

describe("subscription events reconcile authoritative customer state", () => {
  beforeEach(() => {
    linked = null;
    tx.mockReset();
    tx.mockImplementation(async (strings: TemplateStringsArray) =>
      strings.join("?").includes("RETURNING id, email, display_name") && linked ? [linked] : [],
    );
    listSubscriptions.mockReset();
    listSubscriptions.mockResolvedValue(live("active"));
  });

  it("does not let an older failed invoice undo payment recovery", async () => {
    await applyStripeEvent(tx as never, event("customer.subscription.updated", { customer: "cus_1", status: "active" }));
    await applyStripeEvent(tx as never, event("invoice.payment_failed", subscriptionInvoice));
    expect(updates()).toHaveLength(2);
    for (const query of updates()) expect(query).toContain("subscription_status = 'active'");
  });

  it("does not let an older active snapshot resurrect a canceled account", async () => {
    listSubscriptions.mockResolvedValue({ data: [], has_more: false });
    await applyStripeEvent(tx as never, event("customer.subscription.deleted", { id: "sub_1", customer: "cus_1" }));
    await applyStripeEvent(tx as never, event("customer.subscription.updated", { id: "sub_1", customer: "cus_1", status: "active" }));
    expect(updates()).toHaveLength(2);
    for (const query of updates()) expect(query).toContain("subscription_status = 'canceled'");
  });

  it("names the users whose Pro ended, so they leave the MailerLite Pro group", async () => {
    listSubscriptions.mockResolvedValue({ data: [], has_more: false });
    tx.mockImplementation(async (strings: TemplateStringsArray) =>
      strings.join("?").includes("SELECT email FROM users") ? [{ email: "pro@bank.example" }] : [],
    );
    const effects = await applyStripeEvent(tx as never, event("customer.subscription.deleted", { id: "sub_1", customer: "cus_1" }));
    expect(effects.proEnded).toEqual(["pro@bank.example"]);
    expect(issued().find((query) => query.includes("SELECT email FROM users"))).toContain("role = 'viewer'");
  });

  it("names nobody while the subscription is still active or past due", async () => {
    for (const status of ["active", "past_due"]) {
      listSubscriptions.mockResolvedValue(live(status));
      const effects = await applyStripeEvent(tx as never, event("customer.subscription.updated", { customer: "cus_1", status }));
      expect(effects.proEnded).toEqual([]);
    }
    expect(issued().some((query) => query.includes("SELECT email FROM users"))).toBe(false);
  });

  it("keeps access when any other current subscription is active", async () => {
    listSubscriptions.mockResolvedValue({ data: [{ id: "sub_old", status: "canceled" }, { id: "sub_new", status: "active" }], has_more: false });
    await applyStripeEvent(tx as never, event("customer.subscription.deleted", { id: "sub_old", customer: "cus_1" }));
    expect(updates()[0]).toContain("subscription_status = 'active'");
  });

  it("locks the customer before fetching the state, then writes within the caller's transaction", async () => {
    const order: string[] = [];
    tx.mockImplementation(async (strings: TemplateStringsArray) => { order.push(strings.join("?").includes("pg_advisory_xact_lock") ? "lock" : "write"); return []; });
    listSubscriptions.mockImplementation(async () => { order.push("fetch"); return live("active"); });
    await applyStripeEvent(tx as never, event("customer.subscription.updated", { customer: "cus_1", status: "canceled" }));
    // The second write turns off API keys: this subscription's plan (no pro_tier) doesn't include the API.
    expect(order).toEqual(["lock", "fetch", "write", "write"]);
    expect(tx.mock.calls[0]).toContain("feeinsight:billing:cus_1");
  });

  it("fails without a state write when Stripe is unavailable so the transaction can roll back", async () => {
    listSubscriptions.mockRejectedValue(new Error("stripe down"));
    await expect(applyStripeEvent(tx as never, event("customer.subscription.deleted", { customer: "cus_1" }))).rejects.toThrow("stripe down");
    expect(updates()).toEqual([]);
  });

  it.each(["active", "past_due", "canceled", "incomplete"])("never changes staff rows while reconciling %s", async (status) => {
    listSubscriptions.mockResolvedValue(live(status));
    await applyStripeEvent(tx as never, event("customer.subscription.updated", { customer: "cus_1", status }));
    expect(updates()[0]).toContain("AND role IN ('viewer', 'premium')");
  });

  it("starts the grace period only on the first current payment failure", async () => {
    listSubscriptions.mockResolvedValue(live("past_due"));
    await applyStripeEvent(tx as never, event("invoice.payment_failed", subscriptionInvoice));
    expect(updates()[0]).toContain("past_due_since = COALESCE(past_due_since, NOW())");
  });

  it("reconciles invoice.paid to clear payment failure without requiring another event", async () => {
    await applyStripeEvent(tx as never, event("invoice.paid", subscriptionInvoice));
    expect(updates()[0]).toContain("past_due_since = NULL");
    expect(updates()[0]).toContain("subscription_status = 'active'");
  });

  it("ignores unrelated one-time invoices, both paid and failed", async () => {
    await applyStripeEvent(tx as never, event("invoice.payment_failed", { customer: "cus_1" }));
    await applyStripeEvent(tx as never, event("invoice.paid", { customer: "cus_1" }));
    expect(tx).not.toHaveBeenCalled();
    expect(listSubscriptions).not.toHaveBeenCalled();
  });

  it("accepts the subscription reference in older invoice payloads", async () => {
    await applyStripeEvent(tx as never, event("invoice.paid", { customer: "cus_1", subscription: "sub_old_api" }));
    expect(updates()).toHaveLength(1);
  });

  it("welcomes a newly activated checkout and anchors its institution", async () => {
    linked = { id: 7, email: "a@b.com", display_name: "Pat" };
    const effects = await applyStripeEvent(tx as never, event("checkout.session.completed", {
      id: "cs_1", mode: "subscription", payment_status: "paid", customer: "cus_1", metadata: { user_id: "7", institution_id: "8109" },
    }));
    expect(effects.welcome).toEqual([{ email: "a@b.com", name: "Pat", checkoutSessionId: "cs_1", userId: 7 }]);
    expect(issued().join("\n")).toContain("INSERT INTO institution_claims");
    // The owner seat waits for a confirmed email that matches the bank's website (#1405).
    expect(issued().join("\n")).toContain("u.email_confirmed_at IS NOT NULL");
    expect(issued()[1]).toContain("stripe_customer_id IS NULL OR stripe_customer_id = ?");
  });

  it("welcomes a paid checkout whose account /account/welcome or invoice.paid already marked active (#1972)", async () => {
    // RETURNING no longer reads the stored status; the bigint id arrives as text.
    linked = { id: "7", email: "a@b.com", display_name: null };
    const effects = await applyStripeEvent(tx as never, event("checkout.session.completed", {
      id: "cs_1", mode: "subscription", payment_status: "paid", customer: "cus_1", metadata: { user_id: "7" },
    }));
    expect(effects.welcome).toEqual([{ email: "a@b.com", name: null, checkoutSessionId: "cs_1", userId: 7 }]);
    expect(issued().join("\n")).not.toContain("subscription_status !=");
  });

  it("keys the welcome by checkout session, so completed then async_payment_succeeded share one key", async () => {
    linked = { id: 7, email: "a@b.com", display_name: null };
    const session = { id: "cs_1", mode: "subscription", payment_status: "paid", customer: "cus_1", metadata: { user_id: "7" } };
    const first = await applyStripeEvent(tx as never, { ...event("checkout.session.completed", session), id: "evt_a" } as Stripe.Event);
    const second = await applyStripeEvent(tx as never, { ...event("checkout.session.async_payment_succeeded", session), id: "evt_b" } as Stripe.Event);
    expect(first.welcome).toEqual(second.welcome);
    expect(first.welcome[0].checkoutSessionId).toBe("cs_1");
  });

  it("returns before linking or welcoming when a subscription checkout completes unpaid", async () => {
    linked = { id: 7, email: "a@b.com", display_name: null };
    const effects = await applyStripeEvent(tx as never, event("checkout.session.completed", {
      id: "cs_1", mode: "subscription", payment_status: "unpaid", customer: "cus_1", metadata: { user_id: "7" },
    }));
    expect(effects.welcome).toEqual([]);
    expect(tx).not.toHaveBeenCalled();
    expect(listSubscriptions).not.toHaveBeenCalled();
  });

  it("does not reactivate or welcome a delayed checkout after cancellation", async () => {
    linked = { id: 7, email: "a@b.com", display_name: null };
    listSubscriptions.mockResolvedValue({ data: [], has_more: false });
    const effects = await applyStripeEvent(tx as never, event("checkout.session.completed", { mode: "subscription", payment_status: "paid", customer: "cus_1", metadata: { user_id: "7" } }));
    expect(effects.welcome).toEqual([]);
    expect(updates()[0]).toContain("subscription_status = 'canceled'");
  });

  it("supports a paid zero-dollar subscription without a payment method", async () => {
    linked = { id: 7, email: "a@b.com", display_name: null };
    const effects = await applyStripeEvent(tx as never, event("checkout.session.completed", { mode: "subscription", payment_status: "no_payment_required", customer: "cus_1", metadata: { user_id: "7" } }));
    expect(effects.welcome).toHaveLength(1);
  });

  it("uses legacy email linking without allowing replacement of a different customer", async () => {
    await applyStripeEvent(tx as never, event("checkout.session.completed", { mode: "subscription", customer: "cus_1", customer_email: "a@b.com" }));
    expect(issued()[1]).toContain("WHERE (email = ? OR username = ?)");
    expect(issued()[1]).toContain("stripe_customer_id IS NULL OR stripe_customer_id = ?");
  });

  it("grants nothing for an unpaid subscription checkout or a one-time purchase", async () => {
    await applyStripeEvent(tx as never, event("checkout.session.completed", { mode: "subscription", payment_status: "unpaid", customer: "cus_1" }));
    await applyStripeEvent(tx as never, event("checkout.session.completed", { mode: "payment", payment_status: "paid", customer: "cus_1" }));
    expect(tx).not.toHaveBeenCalled();
  });
});

describe("institution report payments", () => {
  beforeEach(() => {
    tx.mockReset();
    tx.mockResolvedValue([]);
  });

  const paidSession = (overrides: Record<string, unknown> = {}) =>
    event("checkout.session.completed", {
      id: "cs_test_1",
      mode: "payment",
      payment_status: "paid",
      amount_total: 30000,
      customer: null,
      metadata: { kind: "institution_report", lead_id: "18" },
      ...overrides,
    });

  it("marks the request paid once and queues the emails", async () => {
    tx.mockResolvedValueOnce([{ id: "18", name: "Pat Lee", email: "pat@example.com", quote_institution_id: "201" }]);
    const effects = await applyStripeEvent(tx as never, paidSession());
    const [sql] = issued();
    expect(sql).toContain("SET paid_at = NOW(), status = 'paid'");
    expect(sql).toContain("paid_at IS NULL");
    expect(effects.reportPaid).toEqual([
      { leadId: 18, name: "Pat Lee", email: "pat@example.com", institutionId: 201, cents: 30000, checkoutSessionId: "cs_test_1" },
    ]);
    expect(effects.welcome).toEqual([]);
  });

  it("never grants Pro for a report payment", async () => {
    await applyStripeEvent(tx as never, paidSession({ customer: "cus_1", metadata: { kind: "institution_report", lead_id: "18", user_id: "5" } }));
    expect(issued().join(" ")).not.toContain("users");
  });

  it("ignores an unpaid session and a missing lead id", async () => {
    await applyStripeEvent(tx as never, paidSession({ payment_status: "unpaid" }));
    await applyStripeEvent(tx as never, paidSession({ metadata: { kind: "institution_report" } }));
    expect(tx).not.toHaveBeenCalled();
  });

  it("sends nothing again for a session already recorded as the payment", async () => {
    tx.mockResolvedValueOnce([]).mockResolvedValueOnce([{ stripe_checkout_session_id: "cs_test_1" }]);
    const effects = await applyStripeEvent(tx as never, paidSession());
    expect(effects.reportPaid).toEqual([]);
    expect(effects.reportDuplicate).toEqual([]);
  });

  it("marks the request paid from a paid report invoice", async () => {
    tx.mockResolvedValueOnce([{ id: "18", name: "Pat Lee", email: "pat@example.com", quote_institution_id: "201" }]);
    const effects = await applyStripeEvent(
      tx as never,
      event("invoice.paid", { id: "in_1", status: "paid", amount_paid: 30000, metadata: { kind: "institution_report", lead_id: "18" } }),
    );
    expect(issued()[0]).toContain("SET paid_at = NOW(), status = 'paid'");
    expect(effects.reportPaid).toEqual([
      { leadId: 18, name: "Pat Lee", email: "pat@example.com", institutionId: 201, cents: 30000, checkoutSessionId: "in_1" },
    ]);
  });

  it("ignores subscription invoices and never marks Pro past due for a failed report invoice", async () => {
    await applyStripeEvent(tx as never, event("invoice.paid", { id: "in_2", status: "paid", amount_paid: 15000, metadata: {} }));
    await applyStripeEvent(
      tx as never,
      event("invoice.payment_failed", { id: "in_3", customer: "cus_1", metadata: { kind: "institution_report", lead_id: "18" } }),
    );
    expect(tx).not.toHaveBeenCalled();
  });

  it("flags a second paid session for an already-paid request so James refunds it", async () => {
    tx.mockResolvedValueOnce([]).mockResolvedValueOnce([{ stripe_checkout_session_id: "cs_first" }]);
    const effects = await applyStripeEvent(tx as never, paidSession());
    expect(effects.reportDuplicate).toEqual([{ leadId: 18, cents: 30000, checkoutSessionId: "cs_test_1" }]);
  });
});

describe("institution report refunds", () => {
  // The lead as stored: paid by `recorded` (a checkout session or invoice id), refunded or not.
  let lead: { id: string; name: string; email: string; stripe_checkout_session_id: string; refunded: boolean } | null;
  beforeEach(() => {
    lead = { id: "23", name: "Pat Lee", email: "pat@example.com", stripe_checkout_session_id: "cs_paid", refunded: false };
    tx.mockReset();
    tx.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const query = strings.join("?");
      if (!lead || Number(lead.id) !== values.find((v) => typeof v === "number")) return [];
      if (query.includes("SET refunded_at")) {
        if (lead.refunded || values[1] !== lead.stripe_checkout_session_id) return [];
        lead.refunded = true;
        return [{ id: lead.id, name: lead.name, email: lead.email }];
      }
      if (query.includes("SELECT id, name, email, stripe_checkout_session_id")) return [lead];
      return [];
    });
    retrievePaymentIntent.mockReset();
    retrievePaymentIntent.mockResolvedValue({ metadata: { kind: "institution_report", lead_id: "23" } });
    retrieveCustomer.mockReset();
    retrieveCustomer.mockResolvedValue({ id: "cus_pro", metadata: {} });
    listSessions.mockReset();
    listSessions.mockResolvedValue({ data: [{ id: "cs_paid" }] });
    listInvoicePayments.mockReset();
    listInvoicePayments.mockResolvedValue({ data: [{ invoice: "in_paid" }] });
  });

  const refund = (overrides: Record<string, unknown> = {}) =>
    event("charge.refunded", { id: "ch_1", refunded: true, amount_refunded: 100, payment_intent: "pi_1", metadata: {}, ...overrides });
  const alert = (revoked: boolean, leadId = 23) =>
    [{ leadId, name: "Pat Lee", email: "pat@example.com", cents: 100, chargeId: "ch_1", revoked }];
  const revokes = () => issued().filter((query) => query.includes("SET refunded_at"));

  it("closes the request when its recorded card payment is refunded in full", async () => {
    const effects = await applyStripeEvent(tx as never, refund());
    expect(retrievePaymentIntent).toHaveBeenCalledWith("pi_1");
    expect(listSessions).toHaveBeenCalledWith({ payment_intent: "pi_1", limit: 1 });
    expect(listInvoicePayments).not.toHaveBeenCalled();
    expect(revokes()[0]).toContain("paid_at IS NOT NULL AND refunded_at IS NULL AND stripe_checkout_session_id = ?");
    expect(lead!.refunded).toBe(true);
    expect(effects.reportRefunded).toEqual(alert(true));
  });

  it("keeps the report open when a duplicate card payment is refunded, and still alerts James", async () => {
    listSessions.mockResolvedValue({ data: [{ id: "cs_duplicate" }] });
    const effects = await applyStripeEvent(tx as never, refund());
    expect(lead!.refunded).toBe(false);
    expect(effects.reportRefunded).toEqual(alert(false));
  });

  it("reads the request from the charge itself when it carries the report metadata", async () => {
    await applyStripeEvent(tx as never, refund({ metadata: { kind: "institution_report", lead_id: "23" } }));
    expect(retrievePaymentIntent).not.toHaveBeenCalled();
    expect(lead!.refunded).toBe(true);
  });

  it("closes an invoice-paid request found through its invoice customer when that invoice is refunded (#1973)", async () => {
    lead = { id: "31", name: "Pat Lee", email: "pat@example.com", stripe_checkout_session_id: "in_paid", refunded: false };
    retrievePaymentIntent.mockResolvedValue({ metadata: {} });
    retrieveCustomer.mockResolvedValue({ id: "cus_inv", metadata: { kind: "institution_report", lead_id: "31" } });
    const effects = await applyStripeEvent(tx as never, refund({ customer: "cus_inv" }));
    expect(retrieveCustomer).toHaveBeenCalledWith("cus_inv");
    expect(listInvoicePayments).toHaveBeenCalledWith({ payment: { type: "payment_intent", payment_intent: "pi_1" }, limit: 1 });
    expect(listSessions).not.toHaveBeenCalled();
    expect(lead!.refunded).toBe(true);
    expect(effects.reportRefunded).toEqual(alert(true, 31));
  });

  it("keeps the report open when a duplicate invoice payment is refunded", async () => {
    lead = { id: "31", name: "Pat Lee", email: "pat@example.com", stripe_checkout_session_id: "in_paid", refunded: false };
    retrievePaymentIntent.mockResolvedValue({ metadata: {} });
    retrieveCustomer.mockResolvedValue({ id: "cus_dup", metadata: { kind: "institution_report", lead_id: "31" } });
    listInvoicePayments.mockResolvedValue({ data: [{ invoice: { id: "in_duplicate" } }] });
    const effects = await applyStripeEvent(tx as never, refund({ customer: "cus_dup" }));
    expect(lead!.refunded).toBe(false);
    expect(effects.reportRefunded).toEqual(alert(false, 31));
  });

  it("keeps the report open when Stripe names no payment for the charge", async () => {
    listSessions.mockResolvedValue({ data: [] });
    const effects = await applyStripeEvent(tx as never, refund());
    expect(revokes()).toEqual([]);
    expect(lead!.refunded).toBe(false);
    expect(effects.reportRefunded).toEqual(alert(false));
  });

  it("reads an expanded invoice customer without another Stripe call, and skips a deleted one", async () => {
    lead = { id: "31", name: "Pat Lee", email: "pat@example.com", stripe_checkout_session_id: "in_paid", refunded: false };
    retrievePaymentIntent.mockResolvedValue({ metadata: {} });
    await applyStripeEvent(tx as never, refund({ customer: { id: "cus_inv", metadata: { kind: "institution_report", lead_id: "31" } } }));
    expect(retrieveCustomer).not.toHaveBeenCalled();
    expect(lead!.refunded).toBe(true);
    tx.mockClear();
    const effects = await applyStripeEvent(tx as never, refund({ customer: { id: "cus_gone", deleted: true } }));
    expect(tx).not.toHaveBeenCalled();
    expect(effects.reportRefunded).toEqual([]);
  });

  it("never reads the customer when the PaymentIntent already names the report", async () => {
    await applyStripeEvent(tx as never, refund({ customer: "cus_inv" }));
    expect(retrieveCustomer).not.toHaveBeenCalled();
  });

  it.each([{}, { customer: "cus_inv" }])("leaves a partly refunded report paid without any Stripe lookup (%j)", async (more) => {
    const effects = await applyStripeEvent(tx as never, refund({ refunded: false, amount_refunded: 50, ...more }));
    expect(tx).not.toHaveBeenCalled();
    expect(retrievePaymentIntent).not.toHaveBeenCalled();
    expect(retrieveCustomer).not.toHaveBeenCalled();
    expect(effects.reportRefunded).toEqual([]);
  });

  it("ignores refunds of anything that isn't a report, such as a Pro charge", async () => {
    retrievePaymentIntent.mockResolvedValue({ metadata: {} });
    const effects = await applyStripeEvent(tx as never, refund({ customer: "cus_pro" }));
    expect(retrieveCustomer).toHaveBeenCalledWith("cus_pro");
    expect(tx).not.toHaveBeenCalled();
    expect(effects.reportRefunded).toEqual([]);
  });

  it("alerts nothing for a redelivered refund of a request already marked refunded", async () => {
    lead!.refunded = true;
    const effects = await applyStripeEvent(tx as never, refund());
    expect(effects.reportRefunded).toEqual([]);
  });

  it("alerts nothing for a request that was never paid", async () => {
    lead = null;
    const effects = await applyStripeEvent(tx as never, refund());
    expect(effects.reportRefunded).toEqual([]);
  });
});

describe("recordStripeEvent", () => {
  beforeEach(() => tx.mockReset());

  it("writes the event id to prod's stripe_event_id column", async () => {
    tx.mockResolvedValue([{ id: 1 }]);
    expect(await recordStripeEvent(tx as never, event("checkout.session.completed", {}))).toBe(true);
    const [sql] = issued();
    expect(sql).toContain("INSERT INTO stripe_events (stripe_event_id, event_type)");
    expect(sql).toContain("ON CONFLICT (stripe_event_id) DO NOTHING");
    expect(tx.mock.calls[0].slice(1)).toEqual(["evt_1", "checkout.session.completed"]);
  });

  it("reports a redelivered event as already processed", async () => {
    tx.mockResolvedValue([]);
    expect(await recordStripeEvent(tx as never, event("checkout.session.completed", {}))).toBe(false);
  });
});
