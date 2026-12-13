# Hamilton, the publisher

Code: `src/hamilton/` (`rule.ts`, `publish.ts`, `carry.ts`, `approvals.ts`, `lock.ts`, `diff.ts`,
`read.ts`, `cli.ts`).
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

## Schedules first (`publish-sources.ts`)
James decided on 2026-12-08 that an institution's fees are published from its fee schedules: the
consumer fee schedule and the business fee schedule, or one combined schedule. "Our system should
be looking at the fee schedules: consumer fee schedule + business fee schedule." When an institution
has no schedule, only pages (product pages, rate sheets, FAQs, pages built by scripts), its fees are
published from those pages. This replaces the one-source rule of 2026-12-06, which ranked documents
by fee count and so could choose a rate sheet or the business schedule alone. Plain code, no model,
run by Atlas right after Darwin and before Deming's score:

1. An institution's schedules are its documents labelled `primary`. Magellan labels at most one per
   audience: the current consumer schedule and the current business schedule (a combined schedule
   is primary for both). A person's supplied file is labelled from its manifest `contentKind`.
2. With at least one schedule, the institution publishes from its schedules (`basis: schedules`).
   With none, it publishes from every one of its documents (`basis: pages`).
3. The choice reads only the documents' labels, never the fees read from them. A schedule the
   reader found nothing on still publishes, and its misses count; the pages do not stand in.
4. Fees Darwin kept from an institution's other documents are set aside with the reason
   `not_a_schedule`, listed in `not-a-schedule.json`, never published. Each institution's basis,
   publishing documents and set-aside documents are in `publish-sources.json`; the run record's
   `publishSources` points to both and counts them.
5. The rule runs on Darwin's verdicts before its twin and reprint rule, which then runs on what is
   kept, so a fee printed on both schedules is published once, and a reprint's copy on a set-aside
   page cannot take the fee away from the schedule.
6. Knox removes a fee read on two documents of one institution before Darwin sees it. It keeps the
   copy on a publishing document (from the same labels, known before Knox reads), then the copy on
   the lowest document id. Until 2026-12-10 the copy that finished reading first was kept, and Knox
   reads in parallel: Oregon run 2 (atlas-2026-12-08T16-28-27-091Z) credited up to 601 of the 2,910
   fees Knox kept on publishing documents to a set-aside copy (a second copy of the same schedule
   fetched under another `?cb=` address, or a page), so they were published nowhere.
7. Fees from casebook texts are tests and are left alone. Rejected fees stay where they were.

Deming's `score.final` (and so the gates) scores every fee Darwin kept from the publishing
documents against the answer key cut to the same documents (`src/deming/scope.ts`): key lines
recorded from set-aside documents leave the final score, so it asks only what publishing promises.
`score.knox` and `score.allSources` still use the whole key, so what the rule leaves out stays
visible. The version is `publish-sources-1` in the run record's `versions`.

## Which fees publish (`rule.ts`)
Every fee Darwin gave a verdict to is counted once, in exactly one place:

| Fee | Goes to |
|---|---|
| Rejected by Darwin | counted by reason in `summary.json` (Darwin's report lists each one) |
| From a casebook excerpt | counted as `caseTextFees`; never published (an excerpt is a test) |
| From a person-supplied file (origin `person_supplied`) | no special trust: every row below applies as to a fetched file, with the date the person got it as the fetch date |
| Kept, flag `disputed_type` | `held.json`, until James decides |
| Kept, quoted from a page read from a scan (OCR) | `held.json`, `ocr_unconfirmed`, until a person confirms it |
| Kept, flag `not_a_fee_name` (its name is a price or a sentence's tail) | `held.json`, until a person names the fee |
| Kept, but not passed today's quote check (`canGoLive` in `src/fees/publish.ts`) | `held.json`, `quote_check_not_current` |
| Kept, document fetched more than 90 days ago | `held.json`, `fetched_over_90_days` |
| Kept, fetch date unknown (or not a past date) | `held.json`, `fetch_date_unknown` |
| Kept, document not in the run's list | `held.json`, `not_on_record` |
| Kept, family not on the shared list (`src/fees/families.ts`) | `held.json`, `family_not_on_list` |
| Kept, everything above passes, a percent | `rate-catalog.json` |
| Kept, everything above passes, a dollar fee (flat, range, free or varies) | `catalog.json` |

A held fee lists every reason that holds it, so lifting one hold shows what still holds it.

**The hold list** is one constant, `HELD_FLAGS` in `src/hamilton/rule.ts`:
`['disputed_type', 'ocr_unconfirmed', 'not_a_fee_name']`. When James decides to publish one of
them, that flag comes off the list in one line (and in this table). `incomplete_audience` came off
on 2026-12-07 (James: "verify and fix"): the held fees checked in a browser that day were on fee
schedules that do not split consumer and business, so they apply to every customer and publish
with their audience unknown.

**Fees from scanned pages** (`ocr_unconfirmed`). OCR can misread a digit the same way twice, and
then no plain-code check can see it (`docs/converter.md`). So every fee whose page Rosetta read
from its image is held. Atlas lists those pages per document (`ocrPages` in the Rosetta stage's
`documents.json`). A person checks the price against the page image and adds the fee to
`out/hamilton/ocr-confirmations.json`, a file edited by hand that no code writes:

```
{ "confirmations": [ { "sourceDocumentId": 1000000000001, "page": 3,
    "quote": "Stop payment order $30.00", "priceKind": "flat", "amountUsd": 30,
    "confirmedBy": "James", "confirmedAt": "2026-12-01" } ] }
```

A confirmation names the document, page, exact quote (spacing aside) and the price confirmed:
`priceKind` and whichever of `amountUsd`, `amountMaxUsd`, `ratePct`, `rateMinUsd`, `rateMaxUsd` the
fee carries (a missing one is null). The price is part of the match (`priceKey`), so a quote that
prints several prices needs one confirmation per row: confirming the $10.00 row does not release
the $5.00 row. The next publish includes each confirmed fee. An entry missing a field, or with an
amount that is not a number, confirms nothing and is listed in the summary's `approvalProblems`. A fee flagged `incomplete_product` is published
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
  price changed, fees expired (over 90 days old), and how many are unchanged. One fee is the same
  fee from version to version when its institution, family, name, product, conditions, audience
  and unit match; rows that share all of those are paired in order of price, by number.
- `summary.json`: the run, the rules in force, the counts, holds and rejections by reason, the
  diff counts and the cutover note.

`out/hamilton/latest.json` then points at the new version. If the pointer cannot be written, the
new folder is removed again, so no version exists that the pointer skips. One publish runs at a
time: Hamilton takes a lock file (`out/hamilton/.publish.lock`) that records its process id and
the time, and refuses while another live process holds it. Two publishes cannot both hold it (one known exception: two publishes starting at the same instant right after a takeover crashed mid-step could both clear the leftover break lock; with one operator this is close to impossible):
- The lock is made in one step: the holder is written to a file of its own, which is then
  hard-linked into place. The link fails when a lock is there, and a lock is never seen
  half-written.
- A lock whose process is gone (a publish that crashed) is stale, as with the spend ledger's lock
  (`src/model/file-ledger.ts`). A lock that cannot be read (empty, say) is treated as held until
  it is 60 seconds old (`UNREADABLE_STALE_MS` in `src/hamilton/lock.ts`), then it is stale too.
- Taking over a stale lock is guarded by a second lock, `.publish.lock.break`, made the same way.
  Only its holder checks the main lock again, deletes it and makes a new one, then lets go of the
  break lock. So two publishes that both find the same stale lock cannot both replace it: the
  second finds the break lock taken and stops. A break lock left by a crash is stale when its
  process is gone or after 60 seconds.
- After making the lock, Hamilton reads it back and goes on only if it holds its own process id.

Hamilton refuses, and writes no version, when:
- the run already has a version (a version is never edited);
- the run, or the latest version's run, does not say when it started (versions are ordered by it);
- the run started before the latest published run (only a newer run replaces it);
- no fee of the run would be published (an empty version would empty the catalog);
- the version would remove too many fees of an institution the run covered (below).

## A run never takes fees down by leaving institutions out
A version is the whole catalog, so a run that read only some institutions must not drop the rest:
that would be the later retraction DB1 suffered. The new version therefore carries forward the
previous version's rows for every institution this run did not cover (did not read a document
of). A carried row keeps the run id it was published from, so a row whose `runId` differs from the
version is a carried one. A carried row whose document is now over 90 days old is not carried
(see expired, below).

For the institutions the run did cover, a fee that is no longer there is listed in `diff.json` as
removed. If an institution would lose more than `MAX_REMOVED_SHARE` of its published fees (10%,
one constant in `src/hamilton/carry.ts`), or every fee it had, the whole version is refused: nothing
is published, the latest stays, and `out/hamilton/refused/<run id>.json` lists each such
institution, every removal, the summary and the held fees, for James. With few fees per
institution today, one removed fee is usually over 10%, so most removals will come to James.

A row whose document is now over 90 days old is **expired**, not removed: it leaves the catalog
because it is old, not because a run took it down. Expired rows are listed in `diff.json` under
`expired` and counted in the summary, are never carried, and never count toward a refusal.

**James's approvals.** To let a refused version publish, James (a person, never an agent) adds an
entry to `out/hamilton/approvals.json`:

    { "approvals": [
      { "runId": "<the refused run id>", "approvedBy": "James", "approvedAt": "2026-12-01",
        "institutions": [ { "institutionId": 100, "removalsHash": "<from the refusal file>" } ] } ] }

The refusal file gives each refused institution a `removalsHash`: a fingerprint of exactly the
removals listed for it (each fee's family, name, product, conditions, audience, unit and price).
Copying that hash into the approval pins it to what James saw. If the
removals are different when the run is published again (another fee would go, or a different
one), the hash no longer matches, the approval does not apply, and the refusal says so.

Then the run is published again by hand (`npm run hamilton -- --run <its run record>`). The
approved institutions' removals no longer refuse that run; any other institution over the limit
still does. An approval names one run, so it never carries over to a later run. An entry missing
a field approves nothing. Every problem with the file (a malformed entry, an approval for other
removals) is listed in the refusal and, when the version publishes anyway, in `summary.json` under
`approvalProblems`. The published `summary.json` lists every approved removal under
`approvedRemovals`, with who approved it, when, and the hash. No code writes this file; Hamilton
only reads it.

**Fee identity depends on Knox's wording.** A fee is matched across versions by its institution,
family, name, product, conditions, audience and unit as Knox wrote them. If Knox words the same
fee differently in two runs ("NSF Fee" and "Non-Sufficient Funds Fee"), the diff shows one fee
removed and one added, and the removal counts toward a refusal. How often that happens (churn) is
not known yet; the first check across several real runs will measure it.

In Atlas, a refused publish leaves the `hamilton` stage `skipped` with the reason, and the run
keeps the status it had before Hamilton ran. A run that published always says `complete`.

## The read layer (`read.ts`)
What the site will need at cutover, over the files only: `loadLatest(dir, now)`,
`loadVersion(dir, id)`, `freshAt(catalog, now)`, `byInstitution(catalog, id)`,
`byFamily(catalog, family)`, `peerMedian(catalog, family, filter)` and `peerRateMedian(...)`.

`loadLatest` applies the 90-day rule again when it reads: a row whose document is now over 90
days old (or has no fetch date) is left out and listed in the catalog's `expired`, with the reason.
A fee is never shown from a document older than 90 days, even if no new run has published since.

A peer median is given per unit and per audience: a monthly fee is never pooled with a per-item
fee, and a consumer fee never with a business fee. Each comes with how many fees and institutions
it is taken over, and `mix`, the fees by audience. Flat and free fees count (free as $0); a range
or a fee that varies has no one price and is left out. The median is over fees, not institutions.
A filter can narrow it to a list of institutions (a peer group) or one audience.

## Running it
Atlas runs Hamilton as its last stage. To publish a run by hand:

`npm run hamilton -- --run out/atlas/runs/<run id>.json [--out out/hamilton]`

It exits 1 when nothing was published, and prints why.
