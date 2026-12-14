# 2026-12-14: institution page reads ran in five rounds, and a failed render did not say which read was slow

**What happened:** a morning brief reported that institution pages still miss their read budget
(Vercel runtime errors, last Dec 13). The error list's per-section counts (about 1,870 "sample
report", 1,840 "branch footprint" and so on) are totals since Oct 18. In the three days to Dec 14
01:00 UTC the production logs show four renders that missed the 15 s budget: `/institution/5036`
at Dec 13 04:28 UTC and `/institution/4338`, `/4551` and `/5724` together at 05:32 UTC, out of
roughly 22,000 institution renders on Dec 11 to 13. Vercel's function metrics for
`/institution/[id]` show a median of about 3 s (Dec 7 to 13), with p95 at 10.8 s and 12.9 s on
Dec 7 and 8 (23,000 and 31,000 renders a day) and 5 to 6 s on Dec 9 to 13. About 1.7 s of the
median is the function's own CPU time.

**Cause:** `InstitutionProfile` read in five rounds: the fees, then the peer explorer, then eight
public-record reads, then the three medians, then the fee share cohort and the sample report. Most
rounds needed nothing from the round before, but each waited for the slowest read of the last. When
one early read stalled, the shared 15 s budget ran out before the later rounds had started, so the
whole page lost its sections at once. The budget's log lines name every read still waiting when it
runs out, so the counts show the order of the rounds, not which query was slow, and nothing logged
how long each read took. Which read stalled on Dec 13 is not known: no tracing is set up and the
logs held nothing else.

**Fix:** every read that needs only the institution now starts as soon as it is read, the two
required fee reads first so they reach a busy pool first. Only the peer explorer (it needs the peer
set) and the fee share cohort (it needs the newest call report) still wait for another read. The
medians are read whenever the catalog shows fees and used only when one is verified; the sample
check is always read and used where it was before. The read budget now times each read
(`timings()`), and a render slower than 8 s logs one warning naming its five slowest reads, so the
next slow render points at its query.

**Lesson:** reads that need only the same key start together; chaining them in rounds makes a page
wait for the slowest read of every round, and one stall starves the sections after it. A shared
deadline's failures say what was still waiting, not what was slow, so time each read and log the
slow ones.

**Guard:** `src/app/(public)/institution/[id]/page-deadline.test.tsx` (every section's read has started before any time passes, and a hanging read is named in the slow-render line); `src/lib/read-deadline.test.ts` (timings); `src/app/(public)/institution/[id]/profile-budget.test.ts`
