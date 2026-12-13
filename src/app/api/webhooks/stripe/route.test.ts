// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ verify:vi.fn(), tx:vi.fn(), record:vi.fn(), apply:vi.fn(), stage:vi.fn(), drain:vi.fn(), status:vi.fn(), headers:vi.fn(), analytics:vi.fn(), proSync:vi.fn(), proRemove:vi.fn(), report:vi.fn() }));
vi.mock("@/lib/api-hardening/route-wrapper",()=>({ withApiRoutePolicy:(_id:string,_method:string,handler:unknown)=>handler }));
vi.mock("@/lib/stripe",()=>({ getStripe:()=>({webhooks:{constructEvent:m.verify}}), getWebhookSecret:()=>"fixture" }));
vi.mock("@/lib/data-store/connection",()=>({ withTransaction:m.tx }));
vi.mock("@/lib/stripe-webhook",()=>({recordStripeEvent:m.record,applyStripeEvent:m.apply}));
vi.mock("@/lib/billing/payment-delivery",()=>({stagePaymentEmails:m.stage,drainPaymentEmails:m.drain,paymentEmailStatus:m.status}));
vi.mock("@/lib/analytics-server",()=>({trackServerEvent:m.analytics}));
vi.mock("next/headers",()=>({headers:m.headers}));
vi.mock("@/lib/email/mailerlite",()=>({syncProCustomerToMailerLite:m.proSync,removeProCustomerFromMailerLite:m.proRemove}));
vi.mock("@/lib/leads/lead-alerts",()=>({reportMailerLiteSync:m.report}));
import { POST } from "./route";
const request=()=>new Request("https://example.invalid/webhook",{method:"POST",body:"{}"});
beforeEach(()=>{
  vi.clearAllMocks();m.analytics.mockResolvedValue(undefined);m.verify.mockReturnValue({id:"evt_test",type:"checkout.session.completed"});
  m.headers.mockResolvedValue(new Map([["stripe-signature","signed"]]));
  m.record.mockResolvedValue(true);m.apply.mockResolvedValue({welcome:[],reportPaid:[],reportDuplicate:[],reportRefunded:[]});
  m.stage.mockResolvedValue([]);m.drain.mockResolvedValue(undefined);m.status.mockResolvedValue({pending:0,review:0});
  m.tx.mockImplementation(async(callback:(tx:unknown)=>Promise<unknown>)=>callback("transaction"));
  m.proSync.mockResolvedValue({status:"synced",subscriberId:"sub_1"});m.proRemove.mockResolvedValue({status:"synced",subscriberId:"sub_1"});m.report.mockResolvedValue(undefined);
});
describe("transactional webhook delivery",()=>{
  it("stages the obligation in the payment transaction before draining",async()=>{
    const order:string[]=[];
    m.tx.mockImplementation(async(callback:(tx:unknown)=>Promise<void>)=>{order.push("begin");await callback("transaction");order.push("commit");});
    m.stage.mockImplementation(async(tx:unknown)=>{expect(tx).toBe("transaction");order.push("stage");return [];});
    m.drain.mockImplementation(async()=>{order.push("drain");});
    expect((await POST(request())).status).toBe(200);expect(order).toEqual(["begin","stage","commit","drain"]);
  });
  it("recovers previously committed obligations on duplicate event delivery",async()=>{
    m.record.mockResolvedValue(false);expect((await POST(request())).status).toBe(200);
    expect(m.apply).not.toHaveBeenCalled();expect(m.stage).not.toHaveBeenCalled();expect(m.drain).toHaveBeenCalledWith("evt_test");
  });
  it("rolls back instead of accepting payment without an obligation",async()=>{
    m.stage.mockRejectedValueOnce(new Error("outbox unavailable"));expect((await POST(request())).status).toBe(500);expect(m.drain).not.toHaveBeenCalled();
  });
  it("requests safe redelivery after an interrupted worker",async()=>{
    m.drain.mockRejectedValueOnce(new Error("interrupted"));expect((await POST(request())).status).toBe(503);
    m.record.mockResolvedValue(false);expect((await POST(request())).status).toBe(200);expect(m.apply).toHaveBeenCalledTimes(1);
  });
  it("keeps retrying pending items but acknowledges visible operator-review items",async()=>{
    m.status.mockResolvedValueOnce({pending:1,review:0});expect((await POST(request())).status).toBe(503);
    m.status.mockResolvedValueOnce({pending:0,review:1});expect((await POST(request())).status).toBe(200);
  });
  it("counts activations once, not again on a delivery retry",async()=>{
    m.stage.mockResolvedValue(["fixture@example.invalid"]);
    await POST(request());m.record.mockResolvedValue(false);await POST(request());
    expect(m.analytics).toHaveBeenCalledTimes(1);expect(m.analytics).toHaveBeenCalledWith("pro_activated",{source:"webhook"});
  });
  it("counts no activation when the checkout's welcome was already staged by another event (#1972)",async()=>{
    m.apply.mockResolvedValue({welcome:[{email:"fixture@example.invalid",name:null,checkoutSessionId:"cs_1",userId:7}],reportPaid:[],reportDuplicate:[],reportRefunded:[]});
    m.stage.mockResolvedValueOnce(["fixture@example.invalid"]).mockResolvedValueOnce([]);
    await POST(request());m.verify.mockReturnValue({id:"evt_async",type:"checkout.session.async_payment_succeeded"});await POST(request());
    expect(m.stage).toHaveBeenCalledTimes(2);expect(m.analytics).toHaveBeenCalledTimes(1);
  });
  it("rejects missing or invalid signatures before any database access",async()=>{
    m.headers.mockResolvedValueOnce(new Map());expect((await POST(request())).status).toBe(400);
    m.verify.mockImplementationOnce(()=>{throw new Error("bad signature");});expect((await POST(request())).status).toBe(400);expect(m.tx).not.toHaveBeenCalled();
  });
  it("reports a Pro sync that still failed after its own retries, once per activation",async()=>{
    m.stage.mockResolvedValue(["fixture@example.invalid"]);
    m.proSync.mockResolvedValue({status:"failed",error:"MailerLite Pro sync failed: HTTP 503"});
    expect((await POST(request())).status).toBe(200);
    expect(m.report).toHaveBeenCalledWith("stripe-webhook checkout.session.completed","fixture@example.invalid",{status:"failed",error:"MailerLite Pro sync failed: HTTP 503"},"Pro sync");
  });
  it("takes a cancelled customer out of the MailerLite Pro group after commit",async()=>{
    m.verify.mockReturnValue({id:"evt_end",type:"customer.subscription.deleted"});
    m.apply.mockResolvedValue({welcome:[],reportPaid:[],reportDuplicate:[],reportRefunded:[],proEnded:["fixture@example.invalid"]});
    expect((await POST(request())).status).toBe(200);
    expect(m.proRemove).toHaveBeenCalledWith("fixture@example.invalid");expect(m.proSync).not.toHaveBeenCalled();
    expect(m.report).toHaveBeenCalledWith("stripe-webhook customer.subscription.deleted","fixture@example.invalid",{status:"synced",subscriberId:"sub_1"},"Pro removal");
    m.record.mockResolvedValue(false);m.proRemove.mockClear();await POST(request());expect(m.proRemove).not.toHaveBeenCalled();
  });
});
