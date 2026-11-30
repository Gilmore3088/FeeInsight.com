# Deming's casebook

Deming owns the score and the casebook. The casebook is the list of mistakes the pipeline made
that someone confirmed, each kept as a case that must pass forever. A fixed mistake that comes
back fails a case, and the change that brought it back does not merge.

Code: `src/deming/casebook.ts` (the case format, loader and validator), `src/deming/casebook-check.ts`
(the checker), `src/deming/casebook-cli.ts` (the command). Tests: `src/deming/casebook.test.ts`.
All plain code: no model, no spending, no switches.

## What a case is
One JSON file per case in `db2/casebook/`, named after its id (`C0001-short-name.json`).

| Field | What it holds |
|---|---|
| `id` | `C` and four digits, then a short name. The same as the file name. Never reused. |
| `causedBy` | The agent whose step went wrong: `magellan`, `rosetta`, `knox` or `darwin`. |
| `cause` | What went wrong, in plain words. |
| `text` | The institution id, the stored text's id and page, the excerpt (the text itself) or null when only the id and page are recorded, and where the text comes from: `stored text`, or `fixture: <repo path>`. |
| `expect` | One or more outcomes the pipeline must give for that text (below). |
| `confirmed` | How it was confirmed (`person` or `practice-key review`), by whom, the date, and where the finding is written down. |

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
- Fixture text that is not in the named fixture file, line for line. Fixture texts use institution
  and text ids from 900,000,000 up, so they can never be taken for a real institution.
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
with 1 when any case fails or any case file has a problem, so CI can gate on it.

To test the pipeline on the casebook: write its texts with `texts`, run Knox on that file
(`node src/knox/cli.ts --texts out/casebook-texts.json ...`, which spends money through the wrapper),
then check the fees and report it writes.

The report file matters. It lists every text the run read and every fee the quote check turned
down. Without it, a case whose text yielded no fee cannot be told apart from a text the run never
read, so that case fails rather than passing on nothing. A case whose text the run did not read
always fails: it was not tested.

Give Knox's records file (`<out>.records.json`), not its plain fees file: the records carry each
fee's family (`overdraft`, `nsf`, `monthly_maintenance`), so a case can catch a fee filed under the
wrong one. The plain fees file is read too, but has no family; a case that names a family then
fails and says the run does not give it.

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

Not cases: the key quotes that run on into the next table cell, and prices the key has wrong.
Those are mistakes in DB1's practice key, not in the pipeline (issue #3041).
