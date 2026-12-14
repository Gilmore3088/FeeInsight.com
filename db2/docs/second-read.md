# Knox's source-line second read

Completion version 3 checks the cited fee against its printed source line. The duplicate and shared-account rules are in
`second-read-policy.md`. On the final turn Knox returns decisions and leaves unsupported lines pending.
The run records a prose lesson as applied only after a model response.

`src/knox/read.ts` exports `completeDocumentRead(input, previous, options)`. It is the same
second-read step the normal reader calls after a valid first submission, with that document's
remaining five-call budget. A replay supplies the saved fees and their families, not a key or a
list of expected misses. It can use up to five additional calls, so replay gains are supplemental
reading, not evidence of equal-budget improvement.

The work list comes only from readable stored source pages, the existing family line picker and
printed price/free/varies markers. It is a candidate-line inventory, not proof that every fee on
every page has been found. Historically unquoted prices have priority, but quoted rows remain
eligible: one quote can contain another price, product, tier or fee the first read omitted.
Unresolved lines move behind lines not yet shown. Batches keep whole source lines and context;
an oversized line remains pending rather than being cut into misleading fragments.

The model can search the same source and returns `action: add`, `fees`, and `reviews`. Each review
names a supplied `lineId`, its exact line `quote`, a `reason`, a `decision` and `feeIds`:

- `added` cites `add:N`, zero-based additions in this reply. Each addition must pass the original
  quote, family, price and record checks. To resolve the line, the cited fee’s quote must cover
  its own printed price or free/variable wording on that line of the same page.
- `covered` cites `kept:N`, an existing fee shown in the current request. An unrelated fee,
  another PDF page or a named product absent from the shown context does not settle the line.
- `not_a_fee` gives a source-grounded reason without fee references. This records the model's
  decision; it is not an independent certification of the decision's accuracy.
- `unresolved` keeps the line pending. Missing or invalid reviews also leave lines pending.

Successful additions are append-only. A later bad reply, call failure or budget stop preserves
the saved read and prior successful additions. `completion.stopKind` separates provider limits,
budget stops and ordinary failures; Atlas records ordinary failures and the CLI exits unsuccessfully
while retaining partial candidates. Every call still uses the one model wrapper and its cap.

`completion` records its version, hash of the complete standard source, actual shown batches,
validated decided IDs and remaining IDs. A resumed queue supplies `checkedLineIds` together with
the matching `sourceHash`; changed text or unknown IDs are refused before a model call. Callers
must preserve the source-bound receipts supporting their checkpoint. Merely showing a line or
returning an empty fee list does not decide it.

Atlas and the Knox CLI persist the completion receipt. Deming uses only its actual source lines
and context; the known-fee list is never evidence that a line was shown. Old runs lacking those
receipts retain an explicitly reconstructed second-look estimate. Changing the final kept quote
cannot change what a new receipt says the model saw.

The entry point returns the entire saved read followed by accepted additions. An experiment
keeps the original candidate/verifier ancestry, verifies genuinely new candidates independently,
and applies the normal publishing-source selection and duplicate rules after combining unpaired
verdicts. It does not replace old per-document reads or turn a replay output into a live fee.

Before release, the reader-change gate still needs either an independently measured practice
score improvement beyond noise or a source-confirmed Deming casebook repair. The unit tests use
mock responses and prove the execution contract, not model accuracy. No sealed key is used here.
