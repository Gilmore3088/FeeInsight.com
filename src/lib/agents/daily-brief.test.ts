import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/data-store/connection", () => ({ sql: vi.fn() }));

import { briefRecipients, buildDailyBrief, dailyBriefEmail, STORAGE_MEASUREMENT_MISSING_ALERT, storageWarningFromLatest, storageWarningLines } from "./daily-brief";
import type { PipelineHealth } from "@/lib/job-health";
import type { PipelineFunnel } from "@/lib/data-store/pipeline-funnel";
import type { RegistryFeedFreshness } from "@/lib/data-store/feed-freshness";
import type { HoovieCadence, HoovieSourceContract } from "./hoovie/contract";
import { buildSourceHealthReport } from "./hoovie/source-health";

function contract(source: string, cadence: HoovieCadence): HoovieSourceContract {
  return { source, loader: source, publisher: "test", licence: { status: "public-domain" }, connection: "bulk-file", cadence, grain: ["institution"], linkKeys: [], tables: [] };
}

function feed(source: string, partial: Partial<RegistryFeedFreshness>): RegistryFeedFreshness {
  return {
    source, latestPeriod: null, lastSuccessAt: null, nextAttemptAt: null, failed: 0, scheduled: 0, lastError: null,
    blocked: 0, blockedHost: null, succeeded: 0, lastFailedAt: null, lastBlockedAt: null, ...partial,
  };
}

const health: PipelineHealth = {
  pipeline_enabled: true,
  provider_automation_enabled: true,
  last_successful_tick_at: "2026-10-03T12:40:00Z",
  minutes_since_successful_tick: 2,
  blocked_ticks_1h: 0,
  stale_running_steps: 0,
  overdue_state_lanes: 0,
  last_published_at: "2026-10-03T10:00:00Z",
  hours_since_last_publish: 2,
  provider_failure_count_24h: 0,
  runs_completed_24h: 14,
  runs_failed_24h: 1,
};

const funnel: PipelineFunnel = {
  institutions: 8750, withFeeUrl: 4620, documentsFetched: 4500, textsRead: 300,
  rawExtracted: 2000, verified: 6500, publishedRows: 3900, publishedInstitutions: 1190, sourcedInstitutions: 260,
};

describe("buildDailyBrief", () => {
  it("reports the goal numbers and never documents downloaded (#1040)", () => {
    const goal = {
      readAt: "2026-10-03T12:00:00Z",
      windowDays: 7,
      coverageCells: { query: "goal.coverage_cells", readyCells: 64, totalCells: 161, institutionsShort: 524, institutionsShortWeekAgo: 480, bySize: [] },
      liveInstitutions: { query: "goal.live_institutions", live: 3858, addedThisWeek: 12, droppedThisWeek: 20 },
      accuracy: null,
      wrongAfterPublish: { query: "goal.wrong_after_publish_7d", published: 1000, wrong: 20, rate: 0.02, housekeeping: 300, topErrors: [] },
      spend: { query: "goal.provider_spend_7d", weekUsd: 60, costPerNewInstitutionUsd: 5, byAgent: [] },
      knoxPasses: null,
      unstatedAudience: { query: "goal.unstated_audience", liveFees: 1000, unknownFees: 997, share: 0.997 },
    };
    const brief = buildDailyBrief({
      health, funnel, goal, stepsByAgent: {}, feed24h: [],
      previous: { funnel: { ...funnel, documentsFetched: 100 }, at: "2026-10-02T12:47:05Z" },
      now: new Date("2026-10-03T12:47:00Z"),
    });
    const text = brief.lines.join("\n");
    expect(text).not.toContain("documents downloaded");
    expect(text).toContain("Coverage: 64 of 161 state and size groups under $10B meet the target; 524 more covered institutions would close the gap (480 7 days ago).");
    expect(text).toContain("Institutions with live fees: 3,858, 12 added in the last 7 days and 20 dropped (net -8).");
    expect(text).toContain("Stored-copy support (secondary): could not be read today.");
    expect(text).toContain("Wrong after publish: 2.0% (20 of 1,000");
    expect(text).toContain("$5.00 per institution added");
    expect(text).toContain("Audience not stated: 99.7% of live fees");
  });

  it("copies the quality ledger into the email (Oct 15)", () => {
    const brief = buildDailyBrief({
      health, funnel, stepsByAgent: {}, feed24h: [], previous: null,
      ledger: {
        answerKey: { precision: 0.874, recall: 0.575, scoredAt: "2026-10-14T16:53:00Z", scorerVersion: 2 },
        liveFees: 76629, storedNotes: 75227, perItemPeriods: 12, noSourceLink: 1338,
      },
      now: new Date("2026-10-15T12:00:00Z"),
    });
    const text = brief.lines.join("\n");
    expect(text).toContain("Quality ledger (live fees now):");
    expect(text).toContain("Answer key (scorer v2, 2026-10-14): 87.4% of the fees we publish are right; we find 57.5% of the fees we should.");
    expect(text).toContain("Knox's note still stored in a live fee's conditions: 75,227 of 76,629 (target 0).");
    expect(text).toContain("NSF, overdraft and returned-item fees stored by a period (James's per-item rule): 12, including overdraft programs");
    expect(text).toContain("Live fees with no link to the bank's own document: 1,338 (target 0).");
  });

  it("summarizes runs, movement since the last brief, and what needs the owner", () => {
    const brief = buildDailyBrief({
      health,
      funnel,
      previous: { funnel: { ...funnel, withFeeUrl: 4600, textsRead: 77, sourcedInstitutions: 239 }, at: "2026-10-02T12:47:05Z" },
      stepsByAgent: { magellan: 412, knox: 260, rosetta: 260, darwin: 3 },
      now: new Date("2026-10-03T12:47:00Z"),
      feed24h: [
        { id: 1, at: "2026-10-03T10:00:00Z", agent: "magellan", runId: 1, stateCode: "GA", tone: "ok", text: "Downloaded 25." },
        { id: 2, at: "2026-10-03T10:05:00Z", agent: "knox", runId: 1, stateCode: "GA", tone: "error", text: "Stopped with an error while working on \"extract\": boom" },
      ],
    });
    expect(brief.subject).toBe("Atlas daily brief: pipeline running, 260 institutions published");
    expect(brief.lines[0]).toBe("What ran: 14 runs finished, 1 failed, 0 blocked. Busiest by completed steps: Magellan (412), Rosetta (260), Knox (260).");
    expect(brief.lines[1]).toBe("Since yesterday: +20 fee URLs, +223 documents read, +21 institutions published.");
    expect(brief.lines[2]).toContain("260 of 8,750 institutions have sourced fees");
    expect(brief.lines[3]).toContain("Needs you:");
    expect(brief.lines.length).toBeLessThanOrEqual(5);
  });

  it("is reassuring when nothing is wrong and has no history on the first day", () => {
    const brief = buildDailyBrief({ health: { ...health, runs_failed_24h: 0 }, funnel, previous: null, stepsByAgent: {}, feed24h: [] });
    expect(brief.lines).toContain("Nothing is stuck. Nothing needs you.");
    expect(brief.lines.some((line) => line.startsWith("Since"))).toBe(false);
    expect(brief.lines[0]).toBe("What ran: 14 runs finished, 0 failed, 0 blocked.");
  });

  it("names the date when the last brief was not yesterday", () => {
    const brief = buildDailyBrief({
      health,
      funnel,
      previous: { funnel: { ...funnel, verified: 6400 }, at: "2026-09-30T12:47:05Z" },
      stepsByAgent: {},
      feed24h: [],
      now: new Date("2026-10-03T12:47:00Z"),
    });
    expect(brief.lines[1]).toBe("Since the last brief (Sep 30): +100 fees verified.");
  });
});

describe("morning brief", () => {
  const base = {
    health,
    funnel,
    previous: null,
    stepsByAgent: {},
    feed24h: [],
    now: new Date("2026-10-06T12:00:00Z"),
  };

  it("leads with the Needs-you list and the spend line", () => {
    const brief = buildDailyBrief({
      ...base,
      needsYou: [
        { id: "lead:1", severity: "critical", area: "Customers", title: "Reply overdue by 4 hours: Pat Lee", detail: "", href: "/admin/leads", action: "Open lead" },
      ],
      spend: {
        readAt: "2026-10-06T12:00:00Z",
        total: { key: "all", todayUsd: 8.35, monthUsd: 23.27, dailyCapUsd: 75, monthlyCapUsd: 500, enabled: true },
        agents: [],
      },
    });
    expect(brief.subject).toBe("Morning brief: 1 thing needs you, pipeline running");
    expect(brief.lines[0]).toBe("1 thing needs you.\n- Reply overdue by 4 hours: Pat Lee. Open lead: https://feeinsight.com/admin/leads");
    expect(brief.lines).toContain("Spend: $8.35 so far today of the $75 daily cap; $23.27 this month of $500 ($476.73 remaining).");
  });

  it("says plainly when nothing needs you", () => {
    const brief = buildDailyBrief({ ...base, needsYou: [] });
    expect(brief.subject).toBe("Morning brief: nothing needs you, pipeline running");
    expect(brief.lines[0]).toBe("Nothing needs you.");
  });

  it("says nothing about storage on a day with no storage warning", () => {
    const brief = buildDailyBrief({ ...base, needsYou: [], storage: { alerts: [], at: "2026-10-05T12:17:00Z" } });
    expect(brief.subject).toBe("Morning brief: nothing needs you, pipeline running");
    expect(brief.lines.join("\n")).not.toContain("Storage");
    expect(storageWarningLines(null)).toEqual([]);
  });

  it("emails Atlas's storage warnings when there are any (Oct 18)", () => {
    const storage = { alerts: ["area_statistics is 2,100 MB, above its 2,000 MB budget; the sources that write it are held"], at: "2026-10-05T12:17:00Z" };
    const brief = buildDailyBrief({ ...base, needsYou: [], storage });
    expect(brief.subject).toBe("Morning brief: 1 thing needs you, storage warning, pipeline running");
    expect(brief.lines[0]).toBe("1 thing needs you.\n- Storage: area_statistics is 2,100 MB, above its 2,000 MB budget; the sources that write it are held.");

    const busy = buildDailyBrief({
      ...base,
      needsYou: [{ id: "lead:1", severity: "critical", area: "Customers", title: "Reply overdue", detail: "", href: "/admin/leads", action: "Open lead" }],
      storage,
    });
    expect(busy.subject).toBe("Morning brief: 2 things need you, storage warning, pipeline running");
    expect(busy.lines[0]).toContain("- Storage: area_statistics is 2,100 MB");

    const older = buildDailyBrief({ ...base, storage });
    expect(older.subject).toContain("storage warning");
    expect(older.lines).toContain("Storage: area_statistics is 2,100 MB, above its 2,000 MB budget; the sources that write it are held.");
    expect(older.lines).not.toContain("Nothing is stuck. Nothing needs you.");
  });

  it("warns when Atlas has not measured the database within the window (Oct 19)", () => {
    const now = new Date("2026-10-20T12:00:00Z");
    const missing = storageWarningFromLatest(null, now);
    expect(missing).toEqual({ alerts: [STORAGE_MEASUREMENT_MISSING_ALERT], at: now.toISOString() });
    const brief = buildDailyBrief({ ...base, needsYou: [], storage: missing });
    expect(brief.subject).toBe("Morning brief: 1 thing needs you, storage warning, pipeline running");
    expect(brief.lines[0]).toContain("- Storage: Atlas has not measured the database in over 36 hours");

    const measured = storageWarningFromLatest({ alerts: '["x is over budget"]', created_at: "2026-10-20T11:00:00Z" }, now);
    expect(measured).toEqual({ alerts: ["x is over budget"], at: "2026-10-20T11:00:00.000Z" });
    expect(storageWarningFromLatest({ alerts: [], created_at: "2026-10-20T11:00:00Z" }, now)?.alerts).toEqual([]);
  });

  it("names a public source that failed or loaded empty, with its reason (#1866)", () => {
    const report = buildSourceHealthReport({
      contracts: [contract("fr-y9c", "quarterly"), contract("hmda", "annual"), contract("fdic-financials", "quarterly")],
      feeds: [
        feed("fr-y9c", { blocked: 2, blockedHost: "www.ffiec.gov", lastBlockedAt: "2026-10-05T03:00:00.000Z" }),
        feed("hmda", { lastSuccessAt: "2026-09-01T00:00:00.000Z", succeeded: 3, failed: 1, lastFailedAt: "2026-10-05T02:00:00.000Z", lastError: "HTTP 503 from ffiec.cfpb.gov" }),
        feed("fdic-financials", { lastSuccessAt: "2026-10-04T00:00:00.000Z", succeeded: 60 }),
      ],
      skips: new Map(),
      now: new Date("2026-10-05T12:00:00Z"),
    });
    const brief = buildDailyBrief({ ...base, needsYou: [], sources: report });
    expect(brief.subject).toBe("Morning brief: public data warning, pipeline running");
    expect(brief.lines[0]).toBe("Public data warning.");
    const section = brief.lines.find((line) => line.startsWith("Public data:"));
    expect(section).toBe([
      "Public data: 2 of 3 sources not fresh (1 failed, 1 empty).",
      "- hmda: failed, 1 partition failed: HTTP 503 from ffiec.cfpb.gov; last nonempty load 2026-09-01; last successful check 2026-09-01",
      "- fr-y9c: empty, www.ffiec.gov refused production's request; no nonempty load recorded",
    ].join("\n"));

    const busy = buildDailyBrief({
      ...base,
      needsYou: [{ id: "lead:1", severity: "critical", area: "Customers", title: "Reply overdue", detail: "", href: "/admin/leads", action: "Open lead" }],
      sources: report,
    });
    expect(busy.subject).toBe("Morning brief: 1 thing needs you, 2 public sources failed or empty, pipeline running");

    const older = buildDailyBrief({ ...base, sources: report });
    expect(older.subject).toContain(", 2 public sources failed or empty,");
    expect(older.lines).not.toContain("Nothing is stuck. Nothing needs you.");
  });

  it("says nothing about public data when every source is fresh", () => {
    const report = buildSourceHealthReport({
      contracts: [contract("fdic-financials", "quarterly")],
      feeds: [feed("fdic-financials", { lastSuccessAt: "2026-10-04T00:00:00.000Z", succeeded: 60 })],
      skips: new Map(),
      now: new Date("2026-10-05T12:00:00Z"),
    });
    const brief = buildDailyBrief({ ...base, needsYou: [], sources: report });
    expect(brief.subject).toBe("Morning brief: nothing needs you, pipeline running");
    expect(brief.lines.join("\n")).not.toContain("Public data");
  });

  it("copies the owner's Gmail unless told otherwise", () => {
    expect(briefRecipients({})).toEqual({ to: "hello@feeinsight.com", cc: ["jlgilmore2@gmail.com"] });
    expect(briefRecipients({ ATLAS_BRIEF_CC: "" })).toEqual({ to: "hello@feeinsight.com", cc: [] });
    expect(briefRecipients({ ATLAS_BRIEF_TO: "jlgilmore2@gmail.com" }).cc).toEqual([]);
  });
});

describe("actionable morning brief", () => {
  const base = { health, funnel, previous: null, stepsByAgent: {}, feed24h: [] };
  it("counts the health and storage warnings plus shown and omitted decisions", () => {
    const needsYou = Array.from({length:7},(_,i)=>({id:`failure:step:registry-source-${i}`, severity:"critical" as const,
      area:"Agents" as const,title:`Source ${i} failing`,detail:"HTTP 400: invalid geography",href:"/admin/atlas/details",action:"See failures"}));
    const brief = buildDailyBrief({...base,health:{...health,overdue_state_lanes:38,runs_blocked_24h:4}, needsYou,
      storage:{alerts:["financial history needs a budget"],at:"2026-10-19T12:17:00Z"}});
    expect(brief.lines[0]).toMatch(/^9 things need you\./);
    expect(brief.lines[0]).toContain("38 state lanes are overdue");
    expect(brief.lines[0]).toContain("Hoovie: Source 0 failing — HTTP 400: invalid geography");
    expect(brief.lines[0]).toContain("See failures: https://feeinsight.com/admin/atlas/details");
    expect(brief.lines[0]).toContain("and 1 more in the console");
    expect(brief.lines[0]).not.toContain("Source 6 failing");
    expect(brief.lines[1]).toContain("1 failed, 4 blocked");
  });

  it("bounds/redacts evidence, escapes HTML and creates only same-site admin links", () => {
    const brief = buildDailyBrief({...base,needsYou:[{id:"failure:step:extract",severity:"critical",area:"Agents",
      title:"<script>alert(1)</script>", detail:`UserID=secret-key\n${"x".repeat(500)}<img src=x>`,href:"//evil.test",action:"Review"}]});
    const email = dailyBriefEmail(brief);
    expect(brief.lines[0]).toContain("Knox:");
    expect(brief.lines[0]).not.toContain("secret-key");
    expect(brief.lines[0]).toContain("UserID=***");
    expect(brief.lines[0]).toContain("…");
    expect(brief.lines[0]).toContain("Review: https://feeinsight.com/admin");
    expect(brief.lines[0].split("\n")).toHaveLength(2);
    expect(email.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain('href="https://feeinsight.com/admin"');
    expect(email.html).not.toContain("evil.test");
    expect(dailyBriefEmail({subject:"test",lines:["Publisher returned https://:::: and https://evil.test/admin"]}).html)
      .not.toContain('href="https://evil.test');
  });

  it("does not describe an empty check as a nonempty load", () => {
    const sources = buildSourceHealthReport({contracts:[contract("empty", "annual")],
      feeds:[feed("empty",{lastSuccessAt:"2026-10-19T12:00:00Z",lastAttemptAt:"2026-10-19T12:00:00Z",lastLoadedAt:null})],
      skips:new Map(),now:new Date("2026-10-19T13:00:00Z")});
    const brief = buildDailyBrief({...base,needsYou:[],sources});
    const text = brief.lines.join("\n");
    expect(text).toContain("last attempt 2026-10-19; no nonempty load recorded; last successful check 2026-10-19");
    expect(text).not.toContain("last success 2026-10-19");
  });
});

describe("Hamilton health in the morning brief (#1921)", () => {
  const base = { health, funnel, previous: null, stepsByAgent: {}, feed24h: [] };
  const report = (askOk: boolean) => ({
    readAt: "2026-10-25T12:00:00.000Z",
    failed: askOk ? 0 : 1,
    checks: [
      { check: "database" as const, ok: true, reason: "7 tables readable", ms: 40 },
      { check: "ask" as const, ok: askOk, reason: askOk ? "answered institution 1 (research)" : "the overdraft research for institution 1 did not load", ms: 900 },
      { check: "export" as const, ok: true, reason: "analysis PDF rendered (4 KB)", ms: 700 },
    ],
  });

  it("puts a failed check at the top of what needs James, and in the subject", () => {
    const brief = buildDailyBrief({ ...base, needsYou: [], hamilton: report(false) });
    expect(brief.subject).toBe("Morning brief: 1 thing needs you, Hamilton check failed, pipeline running");
    expect(brief.lines[0]).toBe([
      "1 thing needs you.",
      "- Hamilton Ask check failed: the overdraft research for institution 1 did not load. See docs/runbooks/hamilton-incident.md.",
    ].join("\n"));

    const older = buildDailyBrief({ ...base, hamilton: report(false) });
    expect(older.subject).toContain("pipeline running, Hamilton check failed,");
    expect(older.lines).not.toContain("Nothing is stuck. Nothing needs you.");
    expect(older.lines.some((line) => line.startsWith("Hamilton Ask check failed"))).toBe(true);
  });

  it("treats a check that could not run as a failure", () => {
    const brief = buildDailyBrief({ ...base, needsYou: [], hamilton: null, hamiltonError: "connect ECONNREFUSED" });
    expect(brief.lines[0]).toContain("- Hamilton health check could not run: connect ECONNREFUSED.");
  });

  it("says nothing about Hamilton when every check passed", () => {
    const brief = buildDailyBrief({ ...base, needsYou: [], hamilton: report(true) });
    expect(brief.subject).toBe("Morning brief: nothing needs you, pipeline running");
    expect(brief.lines.join("\n")).not.toContain("Hamilton");
  });
});

describe("pipeline paused by design (James, Dec 12: DB1 stays paused until DB2 takes over)", () => {
  const now = new Date("2026-12-15T12:00:00Z");
  const pausedHealth: PipelineHealth = {
    ...health,
    pipeline_enabled: false,
    minutes_since_successful_tick: 59,
    overdue_state_lanes: 52,
    hours_since_last_publish: 385,
    runs_completed_24h: 61,
    runs_failed_24h: 0,
  };
  const pause = { reason: "Paused while DB2 is tested (James, 2026-11-29)", changedBy: "James", changedAt: "2026-11-29T18:00:00Z" };
  // The four console items of the Dec 15 brief.
  const needsYou = [
    { id: "attention:pipeline:paused", severity: "critical" as const, area: "Controls" as const, title: "Pipeline is paused", detail: pause.reason, href: "/admin/controls", action: "Review pipeline pause" },
    { id: "attention:schedule:atlas_state_lanes", severity: "warning" as const, area: "Agents" as const, title: "Atlas state lanes is overdue", detail: "Last successful run: Nov 26, 4:00 PM PST", href: "/admin", action: "Open atlas" },
    { id: "attention:schedule:registry_sync", severity: "warning" as const, area: "Agents" as const, title: "Hoovie registry sync is overdue", detail: "Last successful run: Nov 29, 4:00 PM PST", href: "/admin/magellan/registry", action: "Open hoovie" },
    { id: "attention:schedule:monthly_pulse", severity: "warning" as const, area: "Agents" as const, title: "Hamilton monthly pulse (3rd of the month) is overdue", detail: "Last successful run: Nov 2, 4:00 PM PST", href: "/admin/hamilton", action: "Open hamilton" },
  ];
  const storage = { alerts: [STORAGE_MEASUREMENT_MISSING_ALERT], at: now.toISOString() };
  const base = { health: pausedHealth, funnel, stepsByAgent: {}, feed24h: [], needsYou, storage, pause, now };

  it("counts only what the pause does not explain, and folds the rest into one paragraph", () => {
    const brief = buildDailyBrief({ ...base, previous: null });
    // Dec 15 said "9 things need you"; only the Hamilton pulse is not the pause.
    expect(brief.lines[0]).toBe([
      "1 thing needs you.",
      "- Hamilton monthly pulse (3rd of the month) is overdue — Last successful run: Nov 2, 4:00 PM PST. Open hamilton: https://feeinsight.com/admin/hamilton",
    ].join("\n"));
    expect(brief.lines[1]).toBe([
      "Pipeline paused by design since Nov 29 (15 days): Paused while DB2 is tested (James, 2026-11-29). Review pipeline pause: https://feeinsight.com/admin/controls",
      "Expected while paused, nothing to do: 52 state lanes waiting; nothing published for 16 days; Hoovie registry sync waiting; the daily storage measurement and log trims waiting.",
    ].join("\n"));
    expect(brief.subject).toBe("Morning brief: 1 thing needs you, pipeline paused");
    expect(brief.needsYou?.map((item) => item.id)).toEqual(["attention:schedule:monthly_pulse"]);
    expect(brief.needsYouKeys).toEqual(["attention:schedule:monthly_pulse"]);
    const text = brief.lines.join("\n");
    expect(text).not.toContain("Pipeline is paused by an operator.");
    expect(text).not.toContain("minutes ago");
    expect(text).not.toContain("Storage:");
  });

  it("leads with what changed since yesterday and marks what is new", () => {
    const previous = {
      funnel: { ...funnel, verified: funnel.verified - 12 },
      at: "2026-12-14T12:00:05Z",
      needsYouKeys: ["attention:schedule:monthly_pulse", "health:# agent steps are stuck running."],
    };
    const failing = { id: "failure:step:extract", severity: "critical" as const, area: "Agents" as const, title: "Extract failing", detail: "boom", href: "/admin/atlas/details", action: "See failures" };
    const brief = buildDailyBrief({ ...base, previous, needsYou: [failing, ...needsYou] });
    expect(brief.lines[0]).toBe("Since yesterday: +12 fees verified; 1 new thing needs you, 1 cleared.");
    expect(brief.lines[1]).toMatch(/^2 things need you\.\n- New: Knox: Extract failing — boom\. See failures: /);
    expect(brief.lines[1]).toContain("\n- Hamilton monthly pulse");
    expect(brief.lines[1]).not.toContain("New: Hamilton");
    expect(brief.lines[2]).toMatch(/^Pipeline paused by design since Nov 29/);
    expect(brief.lines[3]).toMatch(/^What ran:/);

    const quiet = buildDailyBrief({ ...base, previous: { ...previous, funnel, needsYouKeys: ["attention:schedule:monthly_pulse"] } });
    expect(quiet.lines[0]).toBe("Since yesterday: no change in the database; nothing new needs you.");

    // A brief written before keys were stored marks nothing new.
    const older = buildDailyBrief({ ...base, previous: { funnel, at: previous.at } });
    expect(older.lines[0]).toBe("Since yesterday: no change in the database.");
    expect(older.lines[1]).not.toContain("New:");
  });

  it("keeps real failures visible while paused", () => {
    const brief = buildDailyBrief({
      ...base,
      previous: null,
      health: { ...pausedHealth, stale_running_steps: 2, minutes_since_successful_tick: 300 },
      needsYou: [
        ...needsYou,
        { id: "attention:schedule:registry_sync", severity: "critical" as const, area: "Agents" as const, title: "Hoovie registry sync failed", detail: "", href: "/admin/magellan/registry", action: "Open hoovie" },
      ],
      storage: { alerts: ["area_statistics is 2,100 MB, above its 2,000 MB budget"], at: now.toISOString() },
    });
    expect(brief.lines[0]).toMatch(/^5 things need you\./);
    expect(brief.lines[0]).toContain("Last successful agent tick was 300 minutes ago.");
    expect(brief.lines[0]).toContain("2 agent steps are stuck running.");
    expect(brief.lines[0]).toContain("Storage: area_statistics is 2,100 MB");
    expect(brief.lines[0]).toContain("Hoovie registry sync failed");
    expect(brief.subject).toBe("Morning brief: 5 things need you, storage warning, pipeline paused");
  });

  it("changes nothing while the pipeline runs", () => {
    const running = buildDailyBrief({ ...base, previous: null, health: { ...pausedHealth, pipeline_enabled: true } });
    expect(running.lines[0]).toContain("52 state lanes are overdue by more than 6 hours.");
    expect(running.lines[0]).toContain("Storage: Atlas has not measured the database");
    expect(running.lines.join("\n")).not.toContain("paused by design");
  });

  it("folds stale public sources into one line, and still names failed and empty ones", () => {
    const report = buildSourceHealthReport({
      contracts: [contract("fred", "daily"), contract("fr-y9c", "quarterly"), contract("fdic-financials", "quarterly")],
      feeds: [
        feed("fred", { lastSuccessAt: "2026-11-28T00:00:00.000Z", succeeded: 30 }),
        feed("fr-y9c", { blocked: 2, blockedHost: "www.ffiec.gov", lastBlockedAt: "2026-11-23T03:00:00.000Z" }),
        feed("fdic-financials", { lastSuccessAt: "2026-12-14T00:00:00.000Z", succeeded: 60 }),
      ],
      skips: new Map(),
      now,
    });
    const paused = buildDailyBrief({ ...base, previous: null, sources: report });
    const section = paused.lines.find((line) => line.startsWith("Public data:"))!;
    expect(section).toContain("- fr-y9c: empty");
    expect(section).toContain("- 1 stale: expected while the pipeline is paused");
    expect(section).not.toContain("- fred:");

    const running = buildDailyBrief({ ...base, previous: null, sources: report, health: { ...pausedHealth, pipeline_enabled: true } });
    expect(running.lines.find((line) => line.startsWith("Public data:"))).toContain("- fred: stale");
  });

  it("says plainly when the pause is not readable as an operator's", () => {
    const brief = buildDailyBrief({ ...base, previous: null, pause: null });
    expect(brief.lines[1]).toMatch(/^Pipeline paused by an operator\. Review pipeline pause:/);
  });
});
