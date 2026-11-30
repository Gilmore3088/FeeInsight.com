# Atlas, the run orchestrator

Code: `src/atlas/` (`cycle.ts`, `stages.ts`, `fetch.ts`, `gates.ts`, `record.ts`, `cli.ts`).
Tests: `src/atlas/atlas.test.ts` (run with `npm test`).

## The job
Atlas runs one whole cycle with no person in it, and writes down everything that happened:

1. Magellan finds and fetches sources, when an institution list is given.
2. Rosetta turns every stored text and stored file into one standard text; stored files that
   repeat another file's text or hold no price are listed and not read (below).
3. Knox reads the fees.
4. Darwin checks each fee Knox kept.
5. Deming scores the fees on the practice key.
6. Deming's casebook checks the run: every case passes or fails.
7. Hamilton publishes the run, only when it is complete and its gates passed; otherwise the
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
text when the copy gives one, otherwise unknown) and where it came from (stored text, stored file
or casebook). Hamilton reads it for the 90-day rule and to leave casebook excerpts out.

## Which stored files Knox reads (`select.ts`)
Magellan keeps every source it finds, and Rosetta converts every one. Atlas then leaves a stored
file out of Knox's reading, after conversion and in plain code, when:
- `no_price`: its text holds no dollar amount, no percentage and no written no-charge price
  ("free", "no charge", "no fee", "waived");
- `same_text`: its text is the same as another file of the same institution that is read;
- `contained`: its whole text is inside another, longer file of the same institution that is read.

Texts are compared after Rosetta's tidy-up, ignoring case and white space, against both readings
of a PDF page. The primary schedule is always read. A file whose text is incomplete (a page still
needs image reading) is always read, since its text cannot show what it holds. Files are only
left out in favour of one that is read, so the words left out are always in front of Knox. Stored
texts and casebook texts are always read. Nothing is stored differently: the file stays in
Magellan's folder with its labels. Rosetta's stage counts the files left out by reason
(`filesSkipped`, `skipped_no_price`, `skipped_same_text`, `skipped_contained`, `skippedChars`,
`handedToKnox`) and writes each one, with its reason and the file read instead, to
`skipped-files.json`.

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

## Money
One cycle uses one model wrapper over one ledger file, so Magellan, Knox and Darwin share the
$400 cap and $200 pause James approved. The cycle also has its own budget (`--budget-usd`, at
most $200): it becomes a lower pause point on the same wrapper, counted from what the ledger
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

Calls already sent when the budget is reached can take a cycle a little past it; the $400 cap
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

## Issue drafts
Atlas writes a draft when a stage failed (a casebook case included), when the cycle stopped at
the cap or pause, when a gate was not passed, or when the score dropped. It never calls GitHub.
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
