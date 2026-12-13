# Deming's step audit (the loss funnel)

Code: `src/deming-audit/` (`audit.ts`, `trace.ts`, `text.ts`, `key-side.ts`, `report.ts`, `cli.ts`).
Tests: `src/deming-audit/audit.test.ts`. It is Deming's work in a module of its own, with its own
1,500-line limit (James, 2026-11-30); the size check counts it on its own line.

## The job
After every cycle is scored, plain code (no model, no network) traces every key line and every
reader fee the key has no line for (an extra) to the first step where it went right or wrong, and
gives each step one number of its own. Each step can then be fixed on its own number, and no
agent grades itself: Deming does it, with the scorer's own pairing rule (`docs/scoring.md`),
unchanged. The audit never changes the rule or the key; it reads them.

Atlas runs it as the `audit` stage right after Deming's score. The audit only reports: if it fails,
the failure is recorded (the stage fails and gets an issue draft), but the run's status is decided
without it and it never blocks Hamilton. It writes into the run folder:
- `audit.json`: every key line (its outcome, the step that lost it and why, and what each step
  saw: documents, where the quote is printed, the page and how it was read, whether Knox's first
  message, a search or the second look showed it, what Knox recorded, Darwin's verdict, Deming's
  pairing) and every extra (where it came from, which later step could have stopped it, why).
- `audit.md`: the step numbers, the funnel, and one table per step: in, passed, lost, the top
  reasons, each as "N lines from M institutions", with three examples each; then the extras.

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
| Scope | the key line is something DB2 reads | outside the families; loan, mortgage or credit-card material, judged on the fee's own name only (below) |
| Key | the key line itself is sound | quote not in its own stored text; quote holds no fee name; its dollar price or percent not printed in its own quote |
| Magellan | the institution has a stored document that prints the line | no document stored (with Magellan's review-list reason); documents stored, none prints the quote |
| Rosetta | the line is in text Knox may quote (a page not marked for image reading, or one read by OCR) | in no text read while scanned pages were not read; name and price printed apart (columns split); only on a page marked for image reading, or read by OCR under its confidence floor |
| Knox, excerpt | Knox was shown the line: its first message, a logged search, or the second look | no family word near the line; cut by the first message's length limit |
| Knox, read | a fee Knox kept stands on the line with the key's family, unit and price | nothing reported (and whether the second look showed it); dropped by the quote check (its first problem); filed under another family; another unit; another price; a free entry the key records as its own line (what each side recorded is kept as the line's detail) |
| Darwin | Darwin kept that fee | rejected, with Darwin's reason |
| Deming | the fee is paired with the key line | under 60% alike and the name test fails; the products differ; the fee was paired with another key line (twin key line); paired with a fee at another price |

Scope is a property of the key line: it is judged for every scored line, matched or not, and an
out-of-scope line leaves the funnel at scope and is in no later step's count, so `outOfScopeLines`
is the same for every run on one key. So the funnel's last "passed" is below the run's matched count:
out-of-scope lines the reader matched leave at the scope step. The key's own defects are checked next, only for a line that
was lost: a line the reader
matched is matched whatever its quote looks like. "Its own stored text" is the text the line was
recorded from; when the run does not have it (Atlas `--key-texts`, the CLI's `--texts`), that check
is skipped and said so, never passed.

Where a quote is printed: whole (white space aside, as the quote check compares); `near`, the same
words with other marks between cells (bars, bullets, leader dots) or its cells side by side; `apart`,
its name and every figure are on one page but not together (a table whose columns were taken out
separately); or not at all. Whole and near count as printed.

A key quote often runs on over several fees. Its **own cell** is the cell that prints the key's
price (for a free or varying line, the cell that says free, no charge or varies) and the cells of
words just before it, back to the previous priced cell; its **own name** is
that part before the price, with brackets and conditions ("waived", "unless", "if", "when",
"except") left out. Loan, mortgage and credit-card words are looked for in the own name only, so
another fee's loan words, or "waived for members with a loan", do not put a line out of scope; a
"debit or credit card" is a debit card too and stays in scope.

A reader fee stands on a key line's printed line when the two quotes are the same words, or the
reader's quote is 60% alike the key's own cell: then a different family, unit or price is Knox's
misreading, but only when the reader's fee name names the key's fee: every word of the key's own
name (brackets, conditions, filler and unit words aside) is in the reader's name, and the reader's
name adds no word beyond the two families' own words. A fee of another name ("Replacement Debit
Card" beside "Emergency Card Replacement", "HSA Early Closure" beside "IRA Early Closure", "One Plus
Banking Fax" beside "One Plus Banking") is another fee, and the key line is "nothing reported". A
60%-alike test is used only when the key's own name holds no such word: on its own it let a name
with an extra word ("Fax", "Foreign") pass. When the reader's quote only sits inside a longer key quote, it stands on the line only
at the key's price and not in another known family; otherwise it is another fee of the run-on line,
and the key line is "nothing reported".

Knox's first message and historical second look are rebuilt with today's line picker
(`src/knox/tools.ts`, `src/knox/second-look.ts`). That is an estimate. New source-bound completion
receipts retain the actual shown source lines/context, so Deming uses those instead of rebuilding
from final quotes. The known-fee list is excluded. `secondLookEvidence` says `observed`,
`reconstructed` or `not_asked`; an observed receipt must match the complete standard source hash.

## Extras
Every reader fee left after Deming's pairing that is not on an unscored key line is traced:
- on a key line: a second fee on a line another fee matched (twin read), another family, unit or
  price (Knox; Darwin could have stopped it), a key price that its own quote does not print (the
  key), or the same family, unit and price that the scorer does not pair (Deming);
- on a key line whose price varies: the key cannot score it (the key);
- on no key line: the same fee and price as a key line printed elsewhere (twin printing), loan
  material, a business line the key leaves out, or no key line at all, which needs a person: a fee
  the key leaves out, or not a fee.

## Precision by source document
audit.json's `bySource` and the table "Precision by source document" in audit.md give Deming's
split of the final fees by source document (`docs/scoring.md`). It is a measurement, not a step
number: it is not in `steps` and is never compared run to run. The CLI takes each file's address
from `magellan-files.json`, or, for a run written before files carried one, from Magellan's
`state.json` by the stored file's name.

## Step numbers (in the Atlas run record, `steps`)
`magellanFetchCoveragePct`, `rosettaTextCoveragePct`, `knoxExcerptCoveragePct`, `knoxReadRecallPct`
(passed / in at each step); `quoteCheckPassPct` (Knox's fees kept / handed in, from Knox's report);
two numbers that move only with Darwin: `darwinKeptMatchesPct` (of Knox's fees that pair with a key
line at its price, the share Darwin kept) and `darwinRejectedExtrasPct` (of Knox's fees that pair with
no key line, the share Darwin rejected); `scorerLimitLosses` (lines lost at Deming);
`outOfScopeLines` (lines lost at scope); `keyDefects` (lines lost at the key). When Magellan did not
run, its number is the coverage of the stored texts given.

Atlas compares each percentage with the last complete run on the same key that read the same kind
of input (Magellan's stored files, or stored texts given; `comparison.stepsComparedWith`); a step that
drops by more than 1 point is listed in `comparison.stepDrops` and gets an issue draft. Counts are
not compared. As with the score, a drop does not fail the run.
