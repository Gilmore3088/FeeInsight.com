# Hamilton, the publisher

Code: `src/hamilton/` (`rule.ts`, `publish.ts`, `diff.ts`, `read.ts`, `cli.ts`).
Tests: `src/hamilton/hamilton.test.ts`, with fixtures in `src/hamilton/fixtures/` (run with `npm test`).

## The job
Hamilton publishes the fees of one Atlas run that pass every gate, and nothing else. It is plain
code: no model, no database, no network. It writes files; the live site does not read them.
**Switching the site to these files (cutover) is James's decision.** Until then Hamilton only shows
what would be published and what would change.

DB1 took fees down after they went live. Hamilton never does: a fee is published only after
Darwin and every gate have passed, and there is no later pass that takes fees back. A newer run
makes a newer version; an older version is never touched.

## When a run publishes
Only a run whose record says `complete` and `gatesPassed` (Atlas writes both; `src/atlas/gates.ts`).
A stopped or failed run, or one under a gate, publishes nothing, and Hamilton says why: in Atlas's
`hamilton` stage note, or on the command line. The gates today are the practice-key gates; the
sealed-key score is not wired yet.

`barPassed` (no drop of more than 1 point since the last run) is written into the summary but does
not block publishing, as Atlas does not yet fail a run on a drop. James decides when it should.

## Which fees publish (`rule.ts`)
Every fee Darwin gave a verdict to is counted once, in exactly one place:

| Fee | Goes to |
|---|---|
| Rejected by Darwin | counted by reason in `summary.json` (Darwin's report lists each one) |
| From a casebook excerpt | counted as `caseTextFees`; never published (an excerpt is a test) |
| Kept, flag `disputed_type` or `incomplete_audience` | `held.json`, until James decides |
| Kept, but not passed today's quote check (`canGoLive` in `src/fees/publish.ts`) | `held.json`, `quote_check_not_current` |
| Kept, document fetched more than 90 days ago | `held.json`, `fetched_over_90_days` |
| Kept, fetch date unknown (or not a past date) | `held.json`, `fetch_date_unknown` |
| Kept, document not in the run's list | `held.json`, `not_on_record` |
| Kept, everything above passes, a percent | `rate-catalog.json` |
| Kept, everything above passes, a dollar fee (flat, range, free or varies) | `catalog.json` |

A held fee lists every reason that holds it, so lifting one hold shows what still holds it.

**The hold list** is one constant, `HELD_FLAGS` in `src/hamilton/rule.ts`:
`['disputed_type', 'incomplete_audience']`. When James decides to publish one of them, that flag
comes off the list in one line (and in this table). A fee flagged `incomplete_product` is published
with its product unknown (`product: null`, `flag: "incomplete_product"`). Darwin's suggested
product is never filled in: a suggestion never changes a fee.

**The fetch date** comes from the source: Magellan's fetch date for a file it stored, or the
`fetchedAt` the read-only copy gives a stored text. Atlas writes it per document in
`documents.json`. If it is not known, the fee is not published and is listed.

**Percent fees are first-class.** A fee stated as a percent goes in its own file and is never
pooled with dollar fees, in the catalog, the diff or a median.

## What is written
One folder per run, `out/hamilton/<run id>/`, written whole into a temporary folder and then
renamed, so a version is there complete or not at all:

- `catalog.json`: the dollar fees. Each row: institution id, family, fee name, price kind
  (flat, range, free, varies), amount and highest amount (free is $0, varies has none), unit,
  product, conditions (tiers, waivers and limits as written: the fee record keeps tiers there),
  audience, the exact quote, source document id, page, fetch date, run id, and Darwin's flag.
- `rate-catalog.json`: the rate fees, the same fields with the percent in place of the amounts.
- `held.json`: every held fee with its reasons, and the hold list in force.
- `diff.json`: against the version published before it: fees added, fees removed, fees whose
  price changed, and how many are unchanged. One fee is the same fee from version to version when
  its institution, family, name, product, conditions, audience and unit match.
- `summary.json`: the run, the rules in force, the counts, holds and rejections by reason, the
  diff counts and the cutover note.

`out/hamilton/latest.json` then points at the new version. Hamilton refuses, and writes nothing,
when the run already has a version (a version is never edited), when the run started before the
latest published run (only a newer run replaces it), or when no fee would be published (an empty
version would empty the catalog, so the latest stays).

## The read layer (`read.ts`)
What the site will need at cutover, over the files only: `loadLatest(dir)`, `loadVersion(dir, id)`,
`byInstitution(catalog, id)`, `byFamily(catalog, family)`, `peerMedian(catalog, family, filter)`
and `peerRateMedian(...)`. A peer median is given per unit (a monthly fee is never pooled with a
per-item fee) with how many fees and institutions it is taken over. Flat and free fees count (free
as $0); a range or a fee that varies has no one price and is left out. The median is over fees,
not institutions. A filter can narrow it to a list of institutions (a peer group) or an audience.

## Running it
Atlas runs Hamilton as its last stage. To publish a run by hand:

`npm run hamilton -- --run out/atlas/runs/<run id>.json [--out out/hamilton]`

It exits 1 when nothing was published, and prints why.
