# 2026-12-07: 17 tables had no RLS in their migrations; dev tools carried 33 npm advisories

Under Foundation #1048.

**What happened:** an unsolicited email to hello@ (a scan of the public repo) claimed the MCP SDK
and `@hono/node-server` had open advisories and that tables added after the April 8 RLS sweep
lacked RLS. Checked Dec 7: the advisories were real (full lock audit: 1 critical, 17 high,
13 moderate, 2 low) but all came in through dev tools (shadcn's MCP server, vitest/vite,
eslint); a production-only audit showed 0 high or critical. The named tables were stale
(agent_budgets and institution_dossiers predate the sweep; the fees_* tables were renamed with RLS
on Aug 13). Replaying every migration found 17 public tables that no migration ever puts RLS on:
`fee_index_snapshots` and `institution_fee_snapshots` (April 10), and 15 tables the preview
baseline `20260406_report_jobs.sql` creates with no RLS statement. Prod could not be read in this
session (the Supabase connector refused), so prod state is unconfirmed; the app never uses the
anon key, and the Jan 1 migration stopped new tables inheriting anon grants.
**Cause:** no check ran when a migration created a table, so RLS depended on each author
remembering it. Dev dependencies were never refreshed within their ranges.
**Fix:** migration `20270110000089_rls_on_remaining_tables.sql` enables RLS and revokes anon and
authenticated grants on those 17 tables (no-op where already on; no data change). shadcn 3 -> 4
and an in-range refresh of the lock file take the full audit from 33 entries to 2. `@aws-sdk/xml-builder`
3.972.44 dropped fast-xml-parser, so `aws-xml-builders.test.ts` now probes the wrapper itself, and
the S3 compatibility test uses numeric character references (S3 never sends HTML names like
`&dollar;`, which the new wrapper leaves undecoded). shadcn 4 no longer installs `proxy-addr`, so
`proxy-addr-security.test.ts` now checks the lock file instead (absent, or 2.0.8 or later). Vite
8.4 moved helpers the toolchain test slices out of its bundle; `test-toolchain-security.test.ts`
now takes those helpers with the guard. Two audit entries stay on purpose:
`baseline-browser-mapping` 2.9.19 under next (our reviewed backport of the fix, see the Oct 19
finding) and `browserslist` 4.28.1 that depends on it; shadcn gets its own nested 2.11 copies.
**Lesson:** RLS on every new table is a CI rule, not a habit; and a public repo invites scans, so
dependency advisories, even dev-only ones, get cleared rather than explained.
**Guard:** `src/lib/migrations-rls.test.ts` replays all migrations and fails if any live public
table never has `ENABLE ROW LEVEL SECURITY`.
