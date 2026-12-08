# feeinsight.com — Bank Fee Index

## Brand
Fee Insight is the company and site (feeinsight.com). Bank Fee Index is its product
(the dataset/index); Hamilton is the paid workspace; never "Hamilton Pro" ("Pro" only marks who has paid). Never name the site as the product.
Brand strings live in `src/lib/constants.ts`; `scripts/ci-guards.sh brand-kill` enforces it.
Contact is hello@feeinsight.com (`CONTACT_EMAIL`; feeinsight.com receives mail via ImprovMX). Site email still sends from hello@bankfeeindex.com (`SENDING_EMAIL`).

## Money thesis
A bank/CU marketing, product or pricing manager subscribes to Hamilton, paid
annually. That subscription is the site's goal. The Competitive Fee Position Report ("from $300")
is a high-value lead into Pro, not the goal; free reports and alerts are lead capture. The funnel:
free sample report, then the paid report, then Pro or a Pro demo request. Why us:
live verified fee data (`published_fee_catalog`) + banking domain expertise. Kept fully separate
from the CSI day job.

## How work runs
Four lanes run at once, one builder each: Website (homepage, national index, /for-institutions,
/subscribe), Page templates (every other public page), Data quality (pipeline agents and fee
accuracy) and Hamilton (the Pro workspace). A builder takes only its own lane's items. Work starts
from the roadmap, `handoff/second-account-roadmap.md` on branch `claude/project-thread-awcc9c`
(PR #1597, which is never merged), and the Now list at the top of GitHub issue #1026 (pipeline review
master tracker). Its "Rules for every session" and Phase 0 review-and-merge steps apply to every PR:
one outcome, one branch, one PR, with small related fixes batched into it. Before starting, search
open issues, PRs and `main` for the same outcome, and reuse or explicitly supersede what exists.
- CI runs cost GitHub Actions minutes. Push a branch only when its PR is ready for review and the
  local checks pass. Merge `main` into a branch only for a conflict, a change it depends on (a
  version number or a shared check its gates use), or a new migration: a PR that adds one always
  merges `main` and re-runs `migration-version-kill` before merging, since a clashing number shows
  no conflict. A draft PR runs no CI; marking it ready runs the full suite once, and a merge made
  before `main` moves reuses that result (`docs/project/ci-lifecycle.md`).
- A review finding the PR can fix is fixed in that PR before merge. Anything else becomes a
  checklist line on the issue for its root cause, or on the tracker if no such issue exists. A new
  issue is opened only for a new root cause (James, 2026-10-19; DECISIONS). There is one tracker
  per agent, plus the Foundation tracker for infrastructure, documentation and process work that
  belongs to no agent. A review also names the issues it closes or merges, so duplicates do not
  pile up. The Now list in #1026 (at most three items) sets the order; it is not a cap on issues.
  The lane that owns an agent keeps that agent's tracker current (Data quality: Magellan, Rosetta,
  Knox, Darwin and Foundation; Hamilton: #975): when a PR merges or an issue closes, its line is
  ticked in the same pass.
- Merging runs without James (DECISIONS, 2026-10-18). Batch: at most one PR per page or area a
  day, and fixes from one review ride that PR. A page PR, redesigns included, merges once the
  growthOS review (defined in DECISIONS, 2026-10-18) approves its desktop and phone screenshots,
  an independent reviewer of the exact head finds no blockers, and CI is green. It does not wait
  for James's yes. Other PRs keep the Oct 14 "Reviewed" rule and green CI. Every merge leaves a
  receipt comment naming the head SHA and both review verdicts, on top of the Oct 14 "Reviewed"
  rule, and a PR merges only with that record. The day's merges go to James as one digest with
  screenshots; he can ask for any of them to be reverted. Migrations, production-data changes and
  the other actions Standing rules excludes still need James's yes.
- A PR that closes an issue whose root cause is in a pipeline agent adds a lesson to that agent's
  `src/lib/agents/<agent>/role-lessons.ts` in the same PR, so the agent gets better at its role,
  not only a check (James, 2026-10-20; DECISIONS). `scripts/ci-guards.sh lesson-kill` checks the files.
- No scheduled Claude routines run for Fee Insight without James's say-so. A session ends when
  its PR is open and green.
- Words a visitor reads (pages, headlines, buttons, emails): use the `copywriting` and
  `copy-editing` skills, follow `growth-os/context/editorial-policy.md` (every number has a
  source) and `.agents/product-marketing.md`, and add a short copy-review note to the PR.
- Vercel builds a preview only for PRs that change visible files (pages, components, styles,
  public files, build config, dependencies); check customer-facing changes there.
- Outreach and marketing sends stay parked.
No branch deletion, force-push or direct main push under a general cleanup instruction.

## Standing rules
- Never fake logs, records or numbers. If a count or result isn't known, say so.
- A rule that holds, rejects or re-files a fee ships with its live re-check in Darwin, in the same
  PR, with a dry-run count of the live fees it would take down. Darwin re-checks live fees against
  today's rules (`docs/project/DECISIONS.md`, 2026-10-15).
- Fix the input and the process, not the output (James, 2026-10-19). When a fee error is found,
  first fix the pipeline step that caused it (discovery, document capture, extraction,
  categorisation or verification) so the whole class of error is fixed, then re-run and validate
  the output. A one-off data fix (an admin correction, hold or re-file) comes only as the last step
  after that process fix, never instead of it.
- Accuracy means the share of live published fees whose amount and category match the
  bank's own current fee schedule. The one shared check is `checkFeeAgainstSource` in
  `src/lib/custom-report/source-check.ts`; use it rather than writing another.
- James has standing authorization for clean, merge-ready GitHub PRs to merge without another
  per-PR approval request. Clean means the exact current head is reviewed, required CI/checks are
  green, there is no conflict or unresolved blocking review, and overlapping owners/dependencies
  are reconciled. This standing authorization does NOT by itself authorize database migrations or
  production-data mutations, permissions/security-setting changes, paid-provider activation,
  outreach sending, force-pushes, branch deletion, or another explicitly gated production action.
  Stacked PRs with unresolved release/migration dependencies are not merge-ready. Record the merge
  receipt and continue instead of waiting for another routine merge approval.


## Project memory
`docs/project/` is the project's durable memory; `docs/project/README.md` explains it.
- Before starting work, read the latest file in `docs/project/checkpoints/` and
  `docs/project/LESSONS.md`, the one front door to every decision and lesson.
- When you hit a structural or infrastructure problem, add it as its own file,
  `docs/project/findings/YYYY-MM-DD-short-slug.md`, in the same PR as the fix (or its own PR if
  there is no fix yet). `docs/project/FINDINGS.md` holds entries through 2026-10-09 and takes no
  new ones; `scripts/ci-guards.sh findings-file-kill` enforces it.
- When James makes a decision that changes how work is done, add it to `docs/project/DECISIONS.md`.
- Every new finding and decision also gets a one-line entry in `docs/project/LESSONS.md` in the
  same PR; `scripts/ci-guards.sh lessons-index-kill` enforces it.
- The checkpoint and `docs/project/CHANGELOG.md` come from merged PRs: written by the daily
  routine when it is on, otherwise by the session at the end of a working day.
- Project terms (fee tiers, peer minimums, brand names) are defined in `docs/project/GLOSSARY.md`.
- This file holds rules that stay true. Status and next steps go in a checkpoint, never here.

## Design
Headings never wrap a single word onto its own line. `src/app/globals.css` and
`Reports/studio/template.html` balance h1-h4 (`text-wrap: balance`) and give body text
`text-wrap: pretty`; don't override that per page. `scripts/ci-guards.sh heading-wrap-kill` enforces it.

## Migrations
`supabase/migrations/` must match prod's migration history (`supabase_migrations.schema_migrations`)
file for file, so Supabase's GitHub deploy never re-runs applied SQL. Name a new file with a
14-digit number one higher than the highest file already there (e.g. `20270109000000_name.sql`),
never a lower or duplicate number. `scripts/ci-guards.sh migration-version-kill` enforces the names.

Once the Supabase GitHub link is on, merging a PR that adds a migration runs it on prod, so the
PR must say whether its SQL changes data or must wait for a check. Until then, and for any SQL
James runs by hand in the SQL editor, the steps go in a numbered GitHub issue labeled
`sql-to-run`; a hand-run migration file also needs its history row recorded there.

## Runtime
- Next.js 16 / React 19 / TypeScript is the application and agent control plane. Vercel/Next
  API routes are the runtime boundary.
- Supabase Postgres is the source of truth for institutions, fee data, `agent_runs`,
  `agent_run_steps`, `agent_run_events`, provider usage, and review queues.
- The worker contract is `EXECUTION_BACKEND=agentic_v1` (`src/lib/execution-backend.ts`).
- Provider SDK/model construction lives only in `src/lib/ai-provider.ts`; `provider-kill`
  blocks direct Anthropic SDK imports elsewhere.
- Postgres data access is `src/lib/data-store`.
- Source/document/text access uses `institution_sources`, `source_documents`,
  `source_collection_runs`, and `agent_source_texts`.
- Fee tiers are `raw_fee_observations` (Knox) -> `verified_fee_observations` (Darwin) ->
  `published_fee_records` (Hamilton). Product, report, research and API fee reads use
  `published_fee_catalog` (dollar fees); a fee stated as a rate ("1.1% of the transaction")
  is read from `published_fee_rate_catalog` and never pooled with dollar amounts
  (`src/lib/percent-fees.ts`).
- Pipeline order: Atlas -> Magellan -> Rosetta -> Knox -> Darwin -> Hamilton. Each agent's
  role and boundaries are in `AGENTS.md` and `src/lib/agents/*/AGENTS.md`.

## Hard rules
Most are enforced by `scripts/ci-guards.sh` (`npm run guard:legacy` runs them all in CI).
- No Modal endpoints, Modal env vars, or `.modal.run` URLs.
- No `fee_crawler`, `python -m fee_crawler`, Python crawler tests, or pytest setup.
- No Supabase Edge Functions as a parallel runtime; use typed Next routes and agent modules.
- No `ops_jobs`, `ops_job_id`, `modal_call_id`, `modalCallId`, or `spawnJob`.
- No hidden provider calls while billing/provider health is broken.
- Do not use the Firecrawl connector (it bills James's own account; `.claude/settings.json` denies it). For live pages use plain fetches, WebFetch, Vercel previews, or the pre-installed Playwright Chromium for JavaScript-built pages.
- Every agent action creates or updates a visible agent run/step/event.
- No public prelaunch proxy gate that serves a parallel static site instead of the App Router pages.
- Never read `extracted_fees` (archived; `fee-read-model-kill`). Read `published_fee_catalog`.
- Three controls gate agent work (`src/lib/automation-control.ts`): the `global` provider stop
  blocks only provider steps (`PROVIDER_STEP_KEYS` in `src/lib/agents/types.ts`, paid model
  calls); the `pipeline` control pauses deterministic data steps; the `marketing` control pauses
  growth (marketing) steps (`MARKETING_STEP_KEYS`), and neither pause holds the other's work. The tick checks the provider budget
  only when a provider step is queued. Don't gate deterministic work on provider budget.
- Don't query historical `crawl_*` source tables from app code (`source-read-model-kill`).
- Any change to `/api/v1` or the Claude connector updates the OpenAPI spec and `/api-docs` in the same
  PR and bumps `API_VERSION` in `src/lib/api-v1.ts` (`api-docs-kill`, `src/lib/api-docs-sync.test.ts`).
- Document agents use `institution_id`, `source_document_id`, and `agent_source_texts`
  (`agent-source-contract-kill`).
- Fee-tier agents use the semantic tier tables, never `fees_raw`, `fees_verified`,
  `fees_published`, or `crawl_event_id` (`fee-tier-contract-kill`).
- Don't add one-off data mutation, dedupe, migration, crawler, or provider scripts; that work
  belongs in typed agent modules with run-ledger visibility. `scripts/` holds only the CI
  guards, the production-route build check, and read-only audits.

## Source of truth
- `AGENTS.md` and per-agent `src/lib/agents/*/AGENTS.md`
- `src/lib/agents/run-store.ts`, `src/lib/ai-provider.ts`, `src/lib/data-store/connection.ts`,
  `src/lib/execution-backend.ts`, `scripts/ci-guards.sh`
- `docs/plans/agentic-codebase-cleanup-2026-08-13.md`

Docs under `docs/archive/` (Modal, `fee_crawler`, SQLite, `ops_jobs`) are history, not guidance.
