# Atlas, the run orchestrator

Code: `src/atlas/` (`cycle.ts`, `stages.ts`, `fetch.ts`, `gates.ts`, `record.ts`, `cli.ts`).
Tests: `src/atlas/atlas.test.ts` (run with `npm test`).

## The job
Atlas runs one whole cycle with no person in it, and writes down everything that happened:

1. Magellan finds and fetches sources, when an institution list is given.
2. Rosetta turns every stored text and stored file into one standard text.
3. Knox reads the fees.
4. Darwin checks each fee Knox kept.
5. Deming scores the fees on the practice key.
6. Deming's step audit traces every key line and every extra to the step that lost or made it,
   and gives each step one number (`docs/audit.md`); `audit.json` and `audit.md` go in the run
   folder and the numbers in the run record (`steps`).
7. Deming's casebook checks the run: every case passes or fails.
8. Hamilton publishes the run, only when it is complete and its gates passed; otherwise the
   stage is skipped and its note says why (`docs/hamilton.md`). Its versions go to
   `--publish-out` (default `out/hamilton`).

Atlas does none of that work itself. Each stage calls the agent's own exported functions
(`runMagellan`, `convertSource` and `storedTextSource`, `readDocument`, `checkDocument`,
Deming's `score`, `coverage` and `checkCasebook` over `loadDarwinRun`). Atlas only passes one
stage's output to the next, counts, and keeps every failure. Atlas makes no model call. It is
plain code, like the budgets, the quote check and the score.

## Magellan in the cycle
With `--institutions <list.json>` (each entry an id, a name and a home page address), Magellan
runs first, through the cycle's wrapper and ledger. It fetches only under robots.txt, with a
User-Agent that names the operator: `--contact` (an email or web address) is required with an
institution list, and the stage builds its own fetcher from it, so nothing can be fetched
without one. Its state, stored files, review list and run file stay in its own folder
(`--magellan-out`, default `out/magellan`).

Atlas and Magellan's own command line (`node src/magellan/cli.ts --out ...`) must use the same
folder. Magellan's memory lives there: what it stored, when, which sites refused, which
institutions are blocked and what is fresh. Two folders would mean two memories, so a site that
refused in one could be asked again from the other, and fresh sources would be fetched twice.

Every listed institution's current stored files (primary and supporting) go to Rosetta,
including institutions Magellan skipped because they were checked within 90 days or are
blocked. A stored file's id comes from the institution's id and the file's hash, in its own
range (from 10^12 up): the same file keeps its id from run to run, the same bytes stored for two
institutions get two ids, and a stored text's id is always below the range (Rosetta refuses one
that is not). Without an institution list nothing is fetched and the stage is marked skipped.

Rosetta's stage writes `documents.json` beside the other stage files: for each document, whose it
is, when it was fetched (Magellan's fetch date for a stored file; the `fetchedAt` of a stored
text when the copy gives one, otherwise unknown) and where it came from (stored text, stored file,
person supplied or casebook). Hamilton reads it for the 90-day rule and to leave casebook excerpts out.

## Files a person supplied
Some institutions refuse automated visitors, so Magellan marks them `blocked_for_automation` and
puts them on the review list. A person can download such an institution's fee schedule by hand
and give it to the cycle with `--supplied-files <dir>` (`supplied.ts`):

```
<dir>/manifest.json          [{ "institutionId": 80, "file": "fee-schedule.pdf",
                                "sourceUrl": "https://...", "obtainedAt": "2026-12-01", "note": "..." }]
<dir>/<institutionId>/<file>
```

`sourceUrl` is where the person got the file and `obtainedAt` when; it stands as the fetch date,
so Hamilton's 90-day rule applies. Each file gets an id in the stored-file range from its
institution and bytes, as Magellan's files do, and goes to Rosetta, Knox and Darwin like any
fetched file. `documents.json` labels it `person_supplied`; the Rosetta stage counts it
(`personSupplied`), names the folder and file count in its inputs, and writes
`supplied-files.json` (each file's address and source). Hamilton gives it no special trust: the
quote check, Darwin and every publish rule apply as to a fetched file. A file whose bytes
Magellan already stored for the same institution is read once, as Magellan's
(`suppliedAlreadyFetched`). `--supplied-files` needs `--institutions`: each entry must name an
institution on that list. Each of these is a Rosetta failure naming the item (`suppliedNotRead`),
so nothing is dropped silently:
- a missing manifest, or an entry without a source address;
- an `obtainedAt` that is not a strict ISO date (`2026-12-01` or `2026-12-01T10:15:00Z`), names a
  day that does not exist (`2026-02-30`), or is in the future;
- an institution not on the list, or a listed file that is not there, or whose name differs from
  the file's in case only (names must match exactly);
- a link (file, institution folder or manifest), or anything whose real path is outside the folder
  (a hard link cannot be told from a real file, so copy files in; never hard-link them);
- a file in an institution folder that the manifest does not list;
- anything at the top level other than `manifest.json` and institution folders named by id.

Entries starting with a dot (`.git`, `.DS_Store`) are skipped. A file whose `sourceUrl` is not on
the institution's site (its home page's registrable domain, subdomains included) is still read,
since a schedule may sit on a document host. It is counted (`suppliedSourceOffSite`) and named
in the Rosetta stage's note in the run record, for a person to confirm. Without the option
nothing is supplied. Deming's standalone audit command
(`src/deming-audit/cli.ts`) still reads only `magellan-files.json`; the audit inside the cycle
sees supplied files.

## The casebook in every cycle
The casebook's own texts (`casebookTexts`) are read in the same cycle as the practice texts, by
the same Knox and Darwin, so every case is tested every run. A case whose text id is already a
practice text is checked against the practice read; its excerpt is not added. The casebook stage
checks Darwin's verdicts and Knox's report from this cycle with Deming's checker.

Fees from case texts are never scored, even when a case names a practice-key institution, and
they are written to their own files (`knox-case-fees.json`, `darwin-case-fees.json`);
`knox-fees.json` and `darwin-fees.json` hold practice texts only. Records, verdicts and reports
hold both, since the casebook check reads them.

The casebook stage fails, with an issue draft, when a case fails, a case file has a problem, the
casebook holds no cases, or its folder is missing or cannot be read. The cycle still runs and
the run record is still written.

Every text id must name one document. If an id is used twice (two texts, or a text and a stored
file), Rosetta reads only the first and the stage fails, so no fee is filed under the wrong
document.

## Reusing an earlier run's Knox reads
When a later stage fails after Knox has been paid for (Oregon run 3: the provider's account usage
limit refused Darwin's calls, so 2,630 of 3,312 fees went unchecked), `--knox-from <earlier run
folder>` finishes the cycle without paying Knox again. Atlas reads that run's record
(`<folder>.json`), `knox-records.json`, `knox-report.json` and `documents.json`
(`src/atlas/knox-from.ts`) and uses the reads only when they are exactly what this cycle's Knox
would read:
- that run's Knox stage was `ok` and read every document it lists (none "not read");
- the same model, Knox prompt, fee-page picker, converter and quote check;
- the same documents, both ways, with the same text. A stored file's id comes from its bytes, so
  the same id is the same file. Any other document needs the same source hash in the earlier
  report (written since this change); an older report passes only casebook texts, which are
  scored apart and never published;
- the same publishing documents per institution, since Knox keeps a fee printed on two documents
  on the publishing one.

The run, model and version checks run before anything else, so a refusal spends nothing. Magellan
and Rosetta still run first (Magellan may spend a few cents); if a page changed since, the document
check fails the Knox stage, Darwin is skipped and nothing more is spent. The Knox stage and its
report record `reusedFrom` and make no calls.

## Money
One cycle uses one model wrapper over one ledger file, so Magellan, Knox and Darwin share the
cap and pause point James approved (the figures are in `docs/model-wrapper.md`). The cycle also has its own budget (`--budget-usd`, at
most the pause point): it becomes a lower pause point on the same wrapper, counted from what the ledger
already holds. When the wrapper refuses a call at the cap or the pause, Atlas stops the cycle:

- no more calls go out from any stage;
- institutions and documents not yet reached are listed as such, and fees not yet checked are
  rejected as `not_checked` by Darwin's own rule, so nothing is lost;
- the stages after it are marked skipped, and there is no score for that run;
- the run record says which stage it stopped in, why, and what the ledger held.

A refusal for money is not a failure. Any other error (a model call that failed, a document
that could not be converted) stays a failure, before or after a stop, and Darwin's notes about
fees it could not check are always kept. The stop's issue draft lists what had already gone
wrong in that stage. The pause point is compared with the ledger's whole total, every earlier run
included, so a person decides whether to raise it.

Calls already sent when the budget is reached can take a cycle a little past it; the cap
still holds, because the wrapper counts those calls before it sends them.

## What it writes
- `out/atlas/runs/<run id>.json`, the run record: every stage with its status, inputs, outputs,
  counts, spend and failures; the prompt and checker versions; the key used, with its lines counted by fee family and "outside" every family (`linesByFamily`, from Deming's map in `docs/families.md`); the budget and
  spend; Knox's score and the final score (after Darwin); the gates; the comparison with the
  previous run; and the issue drafts written.
- `out/atlas/runs/<run id>/`: each stage's output files (Magellan's file list; Knox's fees,
  case fees, records and report; Darwin's fees, case fees, verdicts and report; the casebook
  results), in the same shapes as the agents' own CLIs.
- `out/atlas/issues/<run id>-<what>.md`: issue drafts. The first line is the title, the rest is
  the body in plain words.

A stage is `ok`, `failed` (it ran and something in it went wrong, each listed), `stopped` (the
cap or pause was reached in it) or `skipped` (not run: the cycle stopped, a stage it needs gave
nothing, or it was not asked for). The cycle is `complete`, `failed` or `stopped`.

## Gates and the previous run
The final fees are scored on the practice key and compared with the bar in PLAN.md:
precision 97%, recall 85%, coverage 90%. A gate passes when the score is at or above it; no
score means not passed. `gatesPassed` says whether all three passed. Coverage here is Deming's:
the share of the key's institutions with any fee, not yet the share of a defined universe.

Atlas also finds the last `complete` run on the same key (a stopped or failed run is not a fair
baseline) and flags any of the three that fell by more than 1 point. A drop sets `barPassed` to
false and writes an issue draft, but does not yet fail the command: two runs of one version have
differed by about 2 points (PLAN.md), so a drop inside that noise needs a decision from James
before it becomes a hard fail.

Step by step, each percentage from Deming's step audit (`steps` in the record, `docs/audit.md`) is
compared with the last complete run on the same key that read the same kind of input (Magellan's
files, or stored texts given), named in `comparison.stepsComparedWith`. A step that fell by more
than 1 point is listed in `comparison.stepDrops` and gets its own issue draft naming the step. It
does not change `barPassed` or the exit code. A run from before the audit has no step numbers and
is not compared. The audit stage only reports: when it fails, the failure is recorded and drafted,
but the run's status is decided without it and Hamilton is never blocked by it.

## Issue drafts
Atlas writes a draft when a stage failed (a casebook case included), when the cycle stopped at
the cap or pause, when a gate was not passed, or when the score or a step's number dropped. It never calls GitHub.
A later step decides whether to file a draft.

## The practice key only
Atlas runs only the practice key (kind `dev`). It refuses a key of any other kind, and refuses
a key path in the private key folder or with "sealed" in it before anything is opened or written
(the command line checks the real path, links followed). It never reads the `sealed` schema.

## Run
```
node src/atlas/cli.ts --texts <texts.json> --key <practice key.json> --ledger out/ledger.jsonl \
  --model <id> --input-price <usd per million> --output-price <usd per million> --budget-usd <n> \
  [--institutions <list.json> --contact <email or web address>]
```
`texts.json` is the same file Knox's CLI reads. The casebook is read from `casebook/` (change
with `--casebook` and `--root`). It prints the run record's path and any issue drafts, and exits
1 when the cycle stopped or failed or a gate was not passed. Nothing runs it on a schedule; a
person starts it.

## Keys: whole, all families, three families
Atlas takes any practice (`dev`) key. The previous-run comparison is only between runs on the
same key name, so the keys below are never compared with each other.
- The whole practice key (2,305 lines): the honest recall. Lines in no family (loans and the
  like, `docs/families.md`) count as missed, so recall on it cannot pass 88%.
- The key narrowed to every family: `node src/deming/narrow-cli.ts <key.json> all > <out.json>`.
- Milestone 2's three-family key: `node src/deming/narrow-cli.ts <key.json> > <out.json>`, the
  same file as before.
