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
6. Deming's casebook checks the run (a slot today, wired once the casebook merges, PR #3045).

Atlas does none of that work itself. Each stage calls the agent's own exported functions
(`convertSource` and `storedTextSource`, `readDocument`, `checkDocument`, Deming's `score` and
`coverage`). Atlas only passes one stage's output to the next, counts, and keeps every failure.
Atlas makes no model call. It is plain code, like the budgets, the quote check and the score.

## Money
One cycle uses one model wrapper over one ledger file, so Knox and Darwin share the $400 cap
and $200 pause James approved. The cycle also has its own budget (`--budget-usd`, at most $200):
it becomes a lower pause point on the same wrapper, counted from what the ledger already holds.
When the wrapper refuses a call at the cap or the pause, Atlas stops the cycle:

- no more calls go out from any stage;
- documents not yet read are listed as not reached, and fees not yet checked are rejected as
  `not_checked` by Darwin's own rule, so nothing is lost;
- the stages after it are marked skipped, and there is no score for that run;
- the run record says which stage it stopped in, why, and what had been spent.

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
(not built into Atlas yet). The cycle is `complete`, `failed` or `stopped`.

## Gates and the previous run
The final fees are scored on the practice key and compared with the bar in PLAN.md:
precision 97%, recall 85%, coverage 90%. A gate passes when the score is at or above it; no
score means not passed. Coverage here is Deming's: the share of the key's institutions with any
fee, not yet the share of a defined universe. Atlas also finds the last run on the same key that
got a score and flags any of the three that fell by more than 1 point.

## Issue drafts
Atlas writes a draft when a stage failed, when the cycle stopped at the cap or pause, when a
gate was not passed, or when the score dropped. It never calls GitHub or any network. A later
step decides whether to file a draft.

## The practice key only
Atlas runs only the practice key (kind `dev`). It refuses a key of any other kind, and refuses
to open a key path in the private key folder or with "sealed" in it. It never reads the `sealed`
schema.

## Run
```
node src/atlas/cli.ts --texts <texts.json> --key <practice key.json> --ledger out/ledger.jsonl \
  --model <id> --input-price <usd per million> --output-price <usd per million> --budget-usd <n>
```
`texts.json` is the same file Knox's CLI reads. It prints the run record's path and any issue
drafts, and exits 1 when the cycle stopped or failed or a gate was not passed. Nothing runs it on
a schedule; a person starts it.

## Wiring the two slots
- Magellan: `CycleInput.fetch` takes a `FetchStage`, which returns the stored files
  (`FileDocument`: document id, institution id, file path, format). The follow-up wraps
  `runMagellan` and maps its stored documents to that shape; Rosetta then converts them.
- Casebook: `CycleInput.casebook` takes a `CasebookStage`, which gets the cycle's kept fees with
  their family, every fee turned down (by Knox's quote check or by Darwin) and the institutions
  read, and returns pass or fail per case. The follow-up passes `checkCasebook` over the loaded
  cases. A failed case makes the stage fail and writes an issue draft.
