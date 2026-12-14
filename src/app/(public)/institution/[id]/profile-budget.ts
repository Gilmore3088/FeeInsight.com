import type { Metadata } from "next";
import type { ReadTiming } from "@/lib/read-deadline";

/**
 * One deadline for every database read in an institution page render (#1919). A saturated
 * connection pool used to hold the page on its loading skeleton until the function was killed
 * at 300 seconds. Now the core reads (the institution and its fees) answer within this budget
 * or the page's error boundary shows, and every other section drops out instead of waiting.
 */
export const PAGE_READ_BUDGET_MS = 15_000;

/** The layout's existence check runs before anything streams; past this the error boundary answers. */
export const LAYOUT_READ_BUDGET_MS = 10_000;

/** Metadata renders before the page; it gets less time and falls back to a plain title. */
export const METADATA_READ_BUDGET_MS = 8_000;

/** The metadata used while the database cannot answer; kept out of the index until a full render. */
export function degradedMetadata(instId: number): Metadata {
  return {
    robots: { index: false, follow: true },
    alternates: { canonical: `/institution/${instId}` },
    title: "Bank and credit union fees",
  };
}

/**
 * A render slower than this logs one line naming its slowest reads. The budget's failures only
 * show which reads were still waiting when it ran out, not which one was slow, so without this
 * line a slow render could not be traced to a query (findings/2026-12-14-institution-page-reads-in-rounds.md).
 */
export const SLOW_RENDER_LOG_MS = 8_000;

/** The log line for a slow render, or null for one within SLOW_RENDER_LOG_MS. */
export function slowRenderLine(instId: number, elapsedMs: number, timings: ReadTiming[]): string | null {
  if (elapsedMs < SLOW_RENDER_LOG_MS) return null;
  const slowest = [...timings]
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 5)
    .map((t) => `${t.label} ${Math.round(t.ms)} ms (${t.outcome})`)
    .join(", ");
  return `Institution page slow render: /institution/${instId} took ${Math.round(elapsedMs)} ms; slowest reads: ${slowest || "none"}`;
}

/** Milliseconds since the render started, read when the render is about to answer. */
export function renderClock(now: () => number = Date.now): () => number {
  const startedAt = now();
  return () => now() - startedAt;
}
