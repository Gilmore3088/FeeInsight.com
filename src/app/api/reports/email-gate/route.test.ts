// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ sql: vi.fn(), presign: vi.fn(), confirm: vi.fn() }));
vi.mock("@/lib/api-hardening/route-wrapper", () => ({ withApiRoutePolicy: (_id: string, _method: string, handler: unknown) => handler }));
vi.mock("@/lib/data-store/connection", () => ({ getSql: () => m.sql }));
vi.mock("@/lib/report-engine/presign", () => ({ generatePresignedUrl: m.presign }));
vi.mock("@/lib/email/lead-capture", () => ({ sendReportDownloadConfirmation: m.confirm }));

import { POST } from "./route";

const post = (body: Record<string, unknown>) =>
  POST(new Request("http://localhost/api/reports/email-gate", { method: "POST", body: JSON.stringify(body) }));
const queries = () => m.sql.mock.calls.map((call) => (call[0] as TemplateStringsArray).join("?").replace(/\s+/g, " "));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("POST /api/reports/email-gate", () => {
  beforeEach(() => {
    m.sql.mockReset();
    m.presign.mockReset().mockResolvedValue("https://files.example/report.pdf?sig=1");
    m.confirm.mockReset().mockResolvedValue({ status: "sent", providerId: "em_1" });
  });

  it("returns the download and sends a new reader the double opt-in", async () => {
    m.sql
      .mockResolvedValueOnce([{ artifact_key: "reports/a.pdf" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const res = await post({ email: "VP@Bank.example", slug: "q4-index" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ downloadUrl: "https://files.example/report.pdf?sig=1" });
    expect(queries()[2]).toContain("INSERT INTO leads");
    await settle();
    expect(m.confirm).toHaveBeenCalledWith("vp@bank.example");
  });

  it("does not ask an already-confirmed reader to confirm again", async () => {
    m.sql
      .mockResolvedValueOnce([{ artifact_key: "reports/a.pdf" }])
      .mockResolvedValueOnce([{ id: 3, email_confirmed_at: "2026-11-01", email_unsubscribed_at: null }])
      .mockResolvedValueOnce([]);
    expect((await post({ email: "vp@bank.example", slug: "q4-index" })).status).toBe(200);
    await settle();
    expect(m.confirm).not.toHaveBeenCalled();
  });

  it("still serves the download when storing the lead fails, and sends nothing", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    m.sql.mockResolvedValueOnce([{ artifact_key: "reports/a.pdf" }]).mockRejectedValueOnce(new Error("db down"));
    const res = await post({ email: "vp@bank.example", slug: "q4-index" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ downloadUrl: "https://files.example/report.pdf?sig=1" });
    await settle();
    expect(m.confirm).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("serves the download even when the confirmation can't be sent", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    m.confirm.mockResolvedValue({ status: "not_configured", reason: "no key" });
    m.sql.mockResolvedValueOnce([{ artifact_key: "reports/a.pdf" }]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    expect((await post({ email: "vp@bank.example", slug: "q4-index" })).status).toBe(200);
    await settle();
    expect(warn).toHaveBeenCalledWith("[/api/reports/email-gate] confirmation not sent", { status: "not_configured", reason: "no key" });
    warn.mockRestore();
  });
});
