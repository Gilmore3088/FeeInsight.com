# Deming's casebook

Deming owns the score and the casebook. The casebook is the list of mistakes the pipeline made
that someone confirmed, each kept as a case that must pass forever. A fixed mistake that comes
back fails a case, and the change that brought it back does not merge.

Code: `src/deming/casebook.ts` (the case format, loader and validator), `src/deming/casebook-check.ts`
(the checker), `src/deming/casebook-cli.ts` (the command). Tests: `src/deming/casebook.test.ts`.
All plain code: no model, no spending, no switches.

## What a case is
One JSON file per case in `db2/casebook/`, named after its id (`C0001-short-name.json`).
`casebook/INDEX.json` lists every case id ever given, in rising order. A new case adds its id at
the end. A case is never removed and a number is never reused: a listed id whose file is missing,
or a file that is not listed, fails validation.

| Field | What it holds |
|---|---|
| `id` | `C` and four digits, then a short name. The same as the file name. Never reused. |
| `causedBy` | The agent whose step went wrong: `magellan`, `rosetta`, `knox` or `darwin`. |
| `cause` | What went wrong, in plain words. |
| `text` | The institution id, the stored text's id and page, the excerpt (the text itself), and where the text comes from: `stored text`, or `fixture: <repo path>`. The excerpt is required for now: DB2's stored texts are not reachable from here yet (no access to the DB2 Supabase project). When they are, a case may give only the text id and page, and the checker will read the stored text itself. |
| `expect` | One or more outcomes the pipeline must give for that text (below). |
| `confirmed` | How it was confirmed (`person` or `practice-key review`), by whom, the date, and where the finding is written down. |

Cases are matched to a run by the stored text, never by institution alone: a fee counts for a
case only when it was read from the case's text (`textId`, the fee record's `sourceDocumentId`).

Each outcome names the fee as the document does (`feeName`), the words that hold it (`quote`), and:
- **present**: a kept fee like it at this price (`priceKind`, `amountUsd`, `amountMaxUsd`,
  `ratePct`). When `product`, `audience`, `unit` or `family` is set, the kept fee must match it too.
- **absent**: no kept fee like it. With a price, no kept fee like it at that price; with a family,
  no kept fee like it in that family.
- **rejected**: no kept fee like it, and the run lists it among the fees it turned down, so it was
  looked at and refused, not missed.

"Like it" is the scorer's rule (`docs/scoring.md`): the names or quotes share at least 60% of
their words, and the same price means the same kind and the same numbers to the cent.

## What the validator refuses
- A number on an outcome that is not printed in its quote. The casebook never invents a price.
- A quote that is not in the excerpt word for word.
- Fixture text that is not in the named fixture file. Each excerpt line must equal a whole line
  of the fixture, trimmed, and be at least 8 characters long. A fixture's lines are split at line
  breaks, at a written `\n` inside a code string, and at HTML tags. The fixture must be a file
  inside the repo. Fixture texts use institution and text ids from 900,000,000 up, so they can
  never be taken for a real institution.
- A case with no excerpt.
- A `present` outcome with no price kind; a flat fee with no amount; a range with one end.
- An unknown agent, a missing cause, a bad id or date, and a model named as the person who
  confirmed.

## The command
Run from `db2/`:
```
npm run casebook                                         # check every case file is valid
npm run casebook -- --fees out/knox-fees.json.records.json --report out/knox-fees.json.report.json
npm run casebook -- --verdicts out/darwin-fees.json.verdicts.json --report out/knox-fees.json.report.json
npm run casebook -- texts --out out/casebook-texts.json  # the casebook's texts, for a Knox run
```
With a run, it prints PASS or FAIL per case with the reasons, then "N of M cases pass". It exits
with 1 when any case fails or any case file has a problem, so CI can gate on it; CI runs
`npm run casebook` on every DB2 change (`.github/workflows/db2.yml`). `--report` on its own is
refused (exit 2): it goes with `--fees` or `--verdicts`.

To test the pipeline on the casebook: write its texts with `texts`, run Knox on that file
(`node src/knox/cli.ts --texts out/casebook-texts.json ...`, which spends money through the wrapper),
then check the records and report it writes.

The report file matters. It lists every text the run read and every fee the quote check turned
down. Without it, a case whose text yielded no fee cannot be told apart from a text the run never
read, so that case fails rather than passing on nothing. A case whose text the run did not read
always fails: it was not tested.

`--fees` takes Knox's records file (`<out>.records.json`). Each record names the text it was read
from and its family (an id from `src/fees/families.ts`; the validator refuses any other), so a case can catch a fee filed
under the wrong one. Knox's plain fees file names no text, so it is refused.

## Darwin
`--verdicts` reads Darwin's `<out>.verdicts.json`. A `kept` verdict is a kept fee; a `rejected`
verdict is a rejected fee, so a `rejected` case passes when Darwin turned the fee down. A fee whose
reason is `not_checked` or `no_stored_text` was never checked: it is neither kept nor rejected,
and every case on that text fails, because it was not tested. Give Knox's report with it, so a text
where Knox kept nothing (and Darwin so saw nothing) still counts as read, and Knox's quote-check
rejections count as rejected. Use `--fees` or `--verdicts`, not both.

## The seed cases
Only mistakes written down in `PLAN.md` from the practice-key review are cases, and only where
the text needed is in the repo. The practice key's stored texts are not in the repo, so the seed
cases use the repo fixture that holds the same pattern, and say so in `confirmed.record`.

| Case | Agent | Mistake | Text |
|---|---|---|---|
| C0001-slash-cell-is-two-prices | Knox | A "$0/$25" cell read as one range from $0 to $25 | fixture `src/knox/knox.test.ts` |
| C0002-dormant-fee-is-not-monthly-maintenance | Knox | A dormant account fee filed as monthly maintenance | fixture `src/rosetta/fixtures/tabs.html` |
| C0003-missing-product-is-not-a-rejection | Darwin | Real fees at the right price rejected because the record left the product empty | fixture `src/darwin/darwin.test.ts` |
| C0004-below-minimum-account-fee-is-monthly-maintenance | Knox | An account's below-minimum monthly fee filed as minimum_balance | fixture `casebook/fixtures/oregon-knox-prompt-14.txt` (Oregon stored text 1088791648480) |
| C0005-waiver-line-is-a-condition-not-a-fee | Knox | A waiver line ("Enrolled in eStatements ... No Fee") read as a free fee | fixture `casebook/fixtures/oregon-knox-prompt-14.txt` (Oregon stored text 1187995488394) |
| C0006-free-allowance-is-not-a-fee | Knox | "3 free cashier's checks per month" read as a free fee | fixture `casebook/fixtures/oregon-knox-prompt-14.txt` (Oregon stored text 1566106199471) |

C0004 to C0006 come from Oregon run 2 (`atlas-2026-12-08T16-28-27-091Z`, knox-prompt-13), where all
three fail. On run 3 (`atlas-2026-12-10T18-14-43-799Z`, knox-prompt-14) all six cases pass. Each
was confirmed by a decision of James's (2026-12-07 free allowances, 2026-12-08 below-minimum fees).
Their lines are copied from the stored Oregon texts into a repo fixture, and each case has its own
fixture ids (900000004 to 900000006). Atlas treats a case's text id as a test text, so a case keyed
to a real document would take that document out of the run's score and publishing. The run-2 and run-3 results above were
measured with the cases keyed to the real text ids, before they were given their own.

C0002 also needs the real monthly service fee on the same text ($10.00, as the fixture prints it)
kept as monthly maintenance, so a run that keeps nothing fails it instead of passing.

### Written down but not yet cases (no text in the repo)
These become cases when a person adds the practice document's text id, page and excerpt. The
shape is set; the text and numbers must come from the stored document, never be made up.
- **Paper statement fee filed as monthly maintenance** (Knox, PLAN.md milestone 2, prompt 4).
  One `absent` outcome: the paper statement fee's name and quote, no price, family
  `monthly_maintenance`.
- **Monthly service or equipment fee filed as monthly maintenance** (ATM, safe deposit box, bill
  pay; Knox, same note). The same shape as the paper statement case.
- **A quote that holds only the tail of a row** (Knox, prompt 4: the quote held the price but
  under half of the fee name). One `present` outcome whose quote runs from the fee's name to its
  price.

- **A monthly fee on a card filed as monthly maintenance** (Knox and Darwin, PLAN.md, extras
  review 2026-11-30: a gift card's and a prepaid card's monthly fee). One `absent` outcome in family
  `monthly_maintenance`, or `rejected` against Darwin's verdicts.
- **One account's monthly fee kept twice** (Knox and Darwin, same review: the account's own page
  and the fee table both print it). One `present` outcome; the run must keep it once.

Not cases: the key quotes that run on into the next table cell, and prices the key has wrong.
Those are mistakes in DB1's practice key, not in the pipeline (issue #3041).
