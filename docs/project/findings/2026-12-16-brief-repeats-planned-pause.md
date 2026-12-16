# 2026-12-16: the morning brief repeats a planned pause as news

**What happened:** The Dec 15 morning brief said "9 things need you". Seven of them came from the
DB1 pipeline pause that James chose on Dec 12 (it stays paused until DB2 takes over): the pause
itself, twice; 52 overdue state lanes; nothing published for 385 hours; the registry sync; the
Atlas state lanes schedule; and Atlas not measuring storage (the scoreboard run's
`atlas-city-repair` step is pipeline-scoped and comes first, so the pause holds
`atlas-storage-retention` too). Thirteen stale public sources had the same cause. One more item,
"Last successful agent tick was 59 minutes ago", was a false alarm: the tick cron runs hourly at
:01 (`vercel.json`), but the limit was 20 minutes, written for a 5-minute cron. Only the Hamilton
monthly pulse (last success Nov 2) needed him. The brief also never said what had changed since
the day before beyond the database counts.

**Cause:** The brief counts every health problem and console attention item the same way,
whether or not an operator pause explains it, and the tick limit was not tied to the cron that
actually runs.

**Fix:** This PR. While the pipeline is paused, the brief folds what the pause holds into one
"Pipeline paused by design since <date> (<days>): <reason>" paragraph, and counts only what the
pause does not explain: failed schedules, stuck steps, blocked ticks, a tick outage, storage over
budget, Hamilton. It opens with "Since yesterday", which says how the database moved and how many
items are new or cleared (from `needs_you_keys` stored on the run), and marks new items "New:".
Stale public sources fold into one line while paused; failed and empty ones are still named. The
tick limit is 125 minutes (two missed hourly ticks).

**Lesson:** An alert for a state an operator chose on purpose is noise that hides real problems.
Name the choice once, with its reason and age, and keep counting what it does not explain. A
time limit on a scheduled job is set from the schedule that runs, not the one it was written for.

**Guard:** `src/lib/agents/daily-brief.test.ts` ("pipeline paused by design": the Dec 15 shape
reads as 1 thing; real failures, stuck steps and storage over budget still count while paused)
and `src/lib/job-health.test.ts` (reads the tick cron from `vercel.json` and keeps the limit
between two and three intervals).
