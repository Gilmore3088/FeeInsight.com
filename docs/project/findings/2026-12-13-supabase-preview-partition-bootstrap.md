# 2026-12-13: Supabase Preview failed on every PR with a migration since November

Under Foundation #1048.

**What happened:** the Supabase Preview check failed on every PR that adds a migration (#3028,
#3029, #3079), always at `20260417_agent_events_partitioned.sql` with `"agent_events" is not
partitioned`. Replaying every file from an empty Postgres 16 reproduced it.
**Cause:** the preview baseline `20260406_report_jobs.sql` is a flattened dump: it creates
`agent_events`, `agent_auth_log` and their monthly tables (April to November 2026) as plain
tables, while production's are partitioned. The April 17 and 18 files create the current and next
month's partition when it is missing. Through October both months were in the baseline, so the
step was skipped; from November the next month (December) was missing, and
`CREATE TABLE ... PARTITION OF` on a plain table fails. Production applied both files in April and
never runs them again, so only a fresh replay (a preview branch, `supabase db reset`) breaks.
**Fix:** both files skip the monthly bootstrap when the parent table is not partitioned. On
production nothing changes (the files are already applied, and there the table is partitioned).
All 165 migrations now replay cleanly from empty.
**Lesson:** a migration whose result depends on today's date can pass for months and then break
every fresh rebuild; the full replay has to run in our own CI, not only on the preview.
**Guard:** `.github/workflows/test.yml` e2e job, step "Replay every migration from an empty
database".
