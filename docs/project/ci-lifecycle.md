# How a change moves from branch to main without wasting Actions minutes

Written Dec 8, 2026. Public repos run GitHub Actions free; a private repo on GitHub Free gets
$12 of runner time a month (about 2,000 standard Linux minutes), and Pro gets $18 (about 3,000).
GitHub rounds every job up to a whole minute. With no payment method on file, Actions stops for
the rest of the month once the allowance is used, and `app-tests` can then no longer go green.

## Where the minutes went (Nov 8 to Dec 7, 2026)

About 10,350 billable-equivalent minutes, all on standard Linux runners:

| Source | Minutes | Why |
| --- | ---: | --- |
| `tests` on DB2 PRs (`db2/` only) | 3,165 | 111 runs of the full app suite for code the app never loads |
| `tests` on other PRs | 2,963 | 81 runs, about 37 minutes each; about 2 runs per PR |
| `tests` on pushes to main | 2,794 | every merge re-ran the full suite, about 41% of them DB2-only merges |
| `engineering-verification-gate` | 1,246 | 781 starts: every PR comment (Vercel and Supabase bots comment on each PR), every PR event, and every finished test run |
| `db2` | 176 | 155 runs, about 1 minute each |

One full `tests` run costs about 37 minutes: the unit suite in two shards (about 18), the
database run (6), typecheck and lint (4.5), Knox's gates (2), and about 3 minutes of rounding on
the small jobs.

## The lifecycle

1. **Work locally, then open a draft.** An agent session or a person works on one branch for one
   outcome (CLAUDE.md, "How work runs"). Run the local checks first (`npm run guard:legacy`,
   `npx tsc --noEmit`, `npm run lint`, the tests that touch the change; in `db2/`, `npm test`).
   A PR may be opened as a draft at any time: drafts run nothing.
2. **Mark it ready once.** "Ready for review" runs the full suite once. That run is the PR's
   proof. Further pushes after that should be review fixes, batched into one push.
3. **Review the exact head, then merge soon.** Merging while main has not moved lets the merge
   reuse the PR's green result. If main moved, the merge commit runs the full suite, which is the
   Oct 14 rule that every combined change is tested on main.
4. **DB2 stays in `db2/`.** A change only under `db2/` runs only the `db2` workflow (about 1
   minute). A PR that touches both `db2/` and the app runs both.
5. **Batch.** At most one PR per page or area a day (CLAUDE.md). Small related fixes ride one PR.
   Fewer, fuller PRs are the biggest lever left once the waste below is gone.

## What CI runs when

| Event | `tests` | `db2` | engineering audit |
| --- | --- | --- | --- |
| Draft PR push | nothing | nothing | nothing |
| PR ready, or push to a ready PR | full suite, unless docs-only or `db2/`-only | if `db2/` changed | once, after `tests` finishes (not on DB2 branches) |
| Newer push to the same PR | cancels the older run | cancels the older run | skipped for the cancelled run |
| PR comment | nothing | nothing | nothing (was a run per comment) |
| Merge to main | reuses the PR's green run if the tree is identical; otherwise full suite | if `db2/` changed | nothing |
| Manual dispatch | full suite | n/a | on request |

## Expected minutes

With the November pace of work and these workflow changes, about 4,300 to 5,000 minutes a month:
the DB2 waste and the comment-driven audits go away, and merges reuse PR results when main has
not moved. Following steps 1 and 2 (one full run per PR) brings it to about 38 minutes per app PR
plus about 2 per DB2 PR, which is roughly 2,000 a month at November's 40 app PRs: inside Pro's
allowance and at the edge of Free's.

## Not changed here, needs James's yes

- Repo visibility, the Actions budget or spending limit, and the `main` ruleset.
- Moving any job to arm64 runners (about 17% cheaper per minute) or a self-hosted runner (free,
  but it must be kept running).
