-- Turn on RLS for every public table whose migrations never enabled it (found by the Dec 7
-- security check; `src/lib/migrations-rls.test.ts` now fails on any new one).
-- - fee_index_snapshots and institution_fee_snapshots (20260410) never had it anywhere.
-- - The rest are created by the preview baseline (20260406_report_jobs.sql), which carries no
--   RLS statements, so a database built from migrations (preview branch, db reset) had RLS off.
--   On prod most of these predate the files; the Oct 19 audit found RLS off only on the event-log
--   tables (fixed by 20270110000069). ENABLE is a no-op where it is already on.
-- Backend-only, like every other public table: the app connects as postgres (BYPASSRLS) and no
-- other role or supabase-js client reads these tables, so app reads and writes are unchanged.
-- anon and authenticated lose any leftover grants and would see zero rows if one came back.
-- Schema and grants only: no row is inserted, updated or deleted.

SET lock_timeout = '5s';

DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'fee_index_snapshots',
        'institution_fee_snapshots',
        'agent_auth_log',
        'agent_auth_log_2026_10',
        'agent_auth_log_2026_11',
        'agent_events',
        'agent_events_2026_10',
        'agent_events_2026_11',
        'agent_run_events',
        'agent_run_steps',
        'agent_url_discovery_attempts',
        'ai_api_usage_events',
        'automation_control',
        'automation_control_audit',
        'community_fee_submission_events',
        'community_fee_submissions',
        'gold_standard_verifications'
    ]
    LOOP
        IF to_regclass(format('public.%I', t)) IS NOT NULL THEN
            EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
            EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', t);
        END IF;
    END LOOP;
END $$;

-- Sequences of the two snapshot tables (the others were revoked by 20270101060000's sweep,
-- which covered every public sequence then present).
DO $$
DECLARE
    s TEXT;
BEGIN
    FOREACH s IN ARRAY ARRAY['fee_index_snapshots_id_seq', 'institution_fee_snapshots_id_seq']
    LOOP
        IF to_regclass(format('public.%I', s)) IS NOT NULL THEN
            EXECUTE format('REVOKE ALL ON SEQUENCE public.%I FROM PUBLIC, anon, authenticated', s);
        END IF;
    END LOOP;
END $$;
