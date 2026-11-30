# Deming's step audit (the loss funnel)

Code: `src/deming-audit/` (`audit.ts`, `trace.ts`, `text.ts`, `key-side.ts`, `report.ts`, `cli.ts`).
Tests: `src/deming-audit/audit.test.ts`. It is Deming's work, kept in its own folder so Deming's
scorer stays under its size limit; the size check counts it on its own line.

## The job
After every cycle is scored, plain code (no model, no network) traces every key line and every
reader fee the key has no line for (an extra) to the first step where it went right or wrong, and
gives each step one number of its own. Each step can then be fixed on its own number, and no
agent grades itself: Deming does it, with the scorer's own pairing rule (`docs/scoring.md`),
unchanged. The audit never changes the rule or the key; it reads them.

Atlas runs it as the `audit` stage right after Deming's score. It writes into the run folder:
- `audit.json`: every key line (its outcome, the step that lost it and why, and what each step
  saw: documents, where the quote is printed, the page and how it was read, whether Knox's first
  message, a search or the second look showed it, what Knox recorded, Darwin's verdict, Deming's
  pairing) and every extra (where it came from, which later step could have stopped it, why).
- `audit.md`: the step numbers, the funnel, and one table per step: in, passed, lost, the top
  reasons with counts and three examples each; then the extras.

On a run folder Atlas already wrote:
`node src/deming-audit/cli.ts --run <out/atlas/runs/<run id>> --key <practice key> --texts <texts.json>`.
`--texts` gives the stored texts the run read and the key was recorded from; stored files come
from the run's `magellan-files.json` and are converted again by Rosetta. Practice key only: a path
that looks like the sealed key, or a key of another kind, is refused before it is opened.

## The funnel
A scored key line (a key line with a price; one whose price varies is listed but not scored) is
followed in pipeline order. It passes every step until the first one that lost it; a matched line
passed every step. Each step's number is passed / in.

| Step | Passes when | Loss reasons |
|---|---|---|
| Key | the key line itself is sound | outside the families; loan, mortgage or credit-card material; quote not in its own stored text; quote holds no fee name; its dollar price or percent not printed in its own quote |
| Magellan | the institution has a stored document that prints the line | no document stored (with Magellan's review-list reason); documents stored, none prints the quote |
| Rosetta | the line is in text Knox may quote (a page not marked for image reading, or one read by OCR) | in no text read while scanned pages were not read; name and price printed apart (columns split); only on a page marked for image reading, or read by OCR under its confidence floor |
| Knox, excerpt | Knox was shown the line: its first message, a logged search, or the second look | no family word near the line; cut by the first message's length limit |
| Knox, read | a fee Knox kept stands on the line with the key's family, unit and price | nothing reported (and whether the second look showed it); dropped by the quote check (its first problem); filed under another family; another unit; another price; a free entry the key records as its own line |
| Darwin | Darwin kept that fee | rejected, with Darwin's reason |
| Deming | the fee is paired with the key line | under 60% alike and the name test fails; the products differ; the fee was paired with another key line (twin key line); paired with a fee at another price |

The key's own errors are checked first, but only for a line that was lost: a line the reader
matched is matched whatever its quote looks like. "Its own stored text" is the text the line was
recorded from; when the run does not have it (Atlas `--key-texts`, the CLI's `--texts`), that check
is skipped and said so, never passed.

Where a quote is printed: whole (white space aside, as the quote check compares); `near`, the same
words with other marks between cells (bars, bullets, leader dots) or its cells side by side; `apart`,
its name and every figure are on one page but not together (a table whose columns were taken out
separately); or not at all. Whole and near count as printed.

A reader fee stands on a key line's printed line when the two quotes are the same words, alike by
the scorer's measure (60%), or one sits inside the other and names a fee by itself. A fee of
another family counts only when the quotes are alike, not when it merely sits inside a longer key
quote that joins several fees.

Knox's first message and second look are rebuilt with today's line picker (`src/knox/tools.ts`,
`src/knox/second-look.ts`). For a run read by an older picker that is an estimate, and `audit.md`
says so. The second look is rebuilt only for documents where Knox's report says it was asked.

## Extras
Every reader fee left after Deming's pairing that is not on an unscored key line is traced:
- on a key line: a second fee on a line another fee matched (twin read), another family, unit or
  price (Knox; Darwin could have stopped it), a key price that its own quote does not print (the
  key), or the same family, unit and price that the scorer does not pair (Deming);
- on a key line whose price varies: the key cannot score it (the key);
- on no key line: the same fee and price as a key line printed elsewhere (twin printing), loan
  material, a business line the key leaves out, or no key line at all, which needs a person: a fee
  the key leaves out, or not a fee.

## Step numbers (in the Atlas run record, `steps`)
`magellanFetchCoveragePct`, `rosettaTextCoveragePct`, `knoxExcerptCoveragePct`, `knoxReadRecallPct`
(passed / in at each step); `quoteCheckPassPct` (Knox's fees kept / handed in, from Knox's report);
`darwinDecisionAccuracyPct` (Knox fees Darwin kept that pair with a key line, plus fees it rejected
that pair with none, over all Knox fees judged; fees on unscored key lines and extras the key
caused are left out); `scorerLimitLosses` (lines lost at Deming); `keySideErrors` (lines lost at the
key). When Magellan did not run, its number is the coverage of the stored texts given.

Atlas compares each percentage with the previous complete run on the same key; a step that drops
by more than 1 point is listed in `comparison.stepDrops` and gets an issue draft. Counts are not
compared. As with the score, a drop does not fail the run.
