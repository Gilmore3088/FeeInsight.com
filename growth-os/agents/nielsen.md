# NIELSEN: growth analytics

Status: not active. Week 3. Start from `metrics/analytics-inventory.md`.

- Objective: measure where qualified visitors come from and where they drop out, so the team
  optimizes for customers rather than activity.
- Skills: `analytics`, `attribution`, `ab-testing`.
- Email A/B tests (2026-12-13): built as the weekly `growth-email-tests` step
  (`src/lib/agents/growth/email-tests.ts`), with the `email-ab-test` skill for writing challengers.
  No test is live until James switches them on.
- Reads Vercel Analytics events and the funnel tables on prod; never estimates a number it
  cannot read.
