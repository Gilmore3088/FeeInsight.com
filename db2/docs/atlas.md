# Atlas, the run orchestrator

Code: `src/atlas/` (`cycle.ts`, `stages.ts`, `gates.ts`, `record.ts`, `cli.ts`). Tests:
`src/atlas/atlas.test.ts` (run with `npm test`).

## The job
Atlas runs one whole cycle with no person in it, and writes down everything that happened:

1. Magellan finds and fetches sources (a slot today, wired once Magellan merges, PR #3046).
2. Rosetta turns every stored text and stored file into one standard text.
3. Knox reads the fees.
4. Darwin checks each fee Knox kept.
5. Deming scores the fees on the practice key.
6. Deming's casebook checks the run: every case passes or fails.

Atlas does none of that work itself. Each stage calls the agent's own exported functions
(`convertSource` and `storedTextSource`, `readDocument`, `checkDocument`, Deming's `score`,
`coverage` and `checkCasebook` over `loadDarwinRun`). Atlas only passes one stage's output to the next, counts, and keeps every failure.
Atlas makes no model call. It is plain code, like the budgets, the quote check and the score.

## The casebook in every cycle
The casebook's own texts (`casebookTexts`) are read in the same cycle as the practice texts, by
the same Knox and Darwin, so every case is tested every run. The casebook stage then checks
Darwin's verdicts and Knox's report from this cycle with Deming's checker. A failed case, or a
case file with a problem, makes the stage fail and writes an issue draft. Case texts belong to no
practice-key institution, so they do not change the score.

Every text id must name one document. If an id is used twice (a practice text and a case text, or
a text and a stored file), Rosetta reads only the first and the stage fails, so no fee is filed
under the wrong document.

## Money
One cycle uses one model wrapper over one ledger file, so Knox and Darwin share the $400 cap
and $200 pause James approved. The cycle also has its own budget (`--budget-usd`, at most $200):
it becomes a lower pause point on the same wrapper, counted from what the ledger already holds.
When the wrapper refuses a call at the cap or the pause, Atlas stops the cycle:

- no more calls go out from any stage;
- documents not yet read are listed as not reached, and fees not yet checked are rejected as
  `not_checked` by Darwin's own rule, so nothing is lost;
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
  counts, spend and failures; the prompt and checker versions; the key used; the budget and
  spend; Knox's score and the final score (after Darwin); the gates; the comparison with the
  previous run; and the issue drafts written.
- `out/atlas/runs/<run id>/`: each stage's output files (Knox's fees, records and report,
  Darwin's fees, verdicts and report), in the same shapes as Knox's and Darwin's own CLIs.
- `out/atlas/issues/<run id>-<what>.md`: issue drafts. The first line is the title, the rest is
  the body in plain words.

A stage is `ok`, `failed` (it ran and something in it went wrong, each listed), `stopped` (the
cap or pause was reached in it), `skipped` (not run, because the cycle stopped) or `not_wired`
(not built into Atlas yet; only Magellan). The cycle is `complete`, `failed` or `stopped`.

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
the cap or pause, when a gate was not passed, or when the score dropped. It never calls GitHub or any network. A later
step decides whether to file a draft.

## The practice key only
Atlas runs only the practice key (kind `dev`). It refuses a key of any other kind, and refuses
a key path in the private key folder or with "sealed" in it before anything is opened or written
(the command line checks the real path, links followed). It never reads the `sealed` schema.

## Run
```
node src/atlas/cli.ts --texts <texts.json> --key <practice key.json> --ledger out/ledger.jsonl \
  --model <id> --input-price <usd per million> --output-price <usd per million> --budget-usd <n>
```
`texts.json` is the same file Knox's CLI reads. The casebook is read from `casebook/` (change
with `--casebook` and `--root`). It prints the run record's path and any issue drafts, and exits
1 when the cycle stopped or failed or a gate was not passed. Nothing runs it on a schedule; a
person starts it.

## Wiring Magellan (follow-up, once PR #3046 merges)
`CycleInput.fetch` takes a `FetchStage`, which returns the stored files (`FileDocument`: document
id, institution id, file path, format). The follow-up wraps `runMagellan` and maps its stored
documents to that shape; Rosetta then converts them.
