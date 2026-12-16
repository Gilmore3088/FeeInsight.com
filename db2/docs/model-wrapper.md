# The model wrapper

Code: `src/model/wrapper.ts`. Tests: `src/model/wrapper.test.ts` (run with `npm test`).

## What it does
Every model call in DB2 goes through this one wrapper. No other file may call a model. It does
four things in plain code, with no model involved:

1. **Checks the price first.** Before sending, it works out the worst this call could cost: the
   prompt (estimated at one token per 3 characters, which runs high) plus the full `maxTokens`
   reply at the output price. If money spent so far plus that worst case would pass the cap, it
   refuses and sends nothing. The worst case of calls already sent and not yet answered counts
   too, so several calls at the same time cannot add up to more than the cap.
2. **Pauses at the pause point.** Once money spent reaches the pause point, every call is refused
   until a person resumes.
3. **Writes every call to a ledger**, including refused ones: time, agent, run, model, tokens, cost,
   outcome (`ok`, `refused_cap`, `refused_pause`, `error`) and a note.
4. **Retries carefully.** A 429, a 5xx or a network failure is retried at most twice, waiting 1 s
   then 2 s. Each retry re-checks the pause and the cap. A request that failed but reports tokens
   used is still charged. A 4xx (other than 429) is not retried.
5. **Stops when the provider account's usage limit is reached.** The provider then refuses every
   call until a person raises the limit in its console. The wrapper recognises that reply, writes
   "the API account's usage limit is reached" in the ledger note (its own words, never the
   provider's text) and throws `ProviderLimitError`. Atlas and Magellan stop the cycle on it, as they
   do at the pause point, so the rest is listed as not reached instead of failing one call at a time.
   Oregon run 3 (`atlas-2026-12-10T18-14-43-799Z`) hit this limit and Darwin logged 380 failed
   calls reading only "status 400", which left the cause unknown until someone probed the API by hand.

The API key is passed in by the caller to `anthropicTransport` and is used only in the request
header. It is never logged, stored or put in an error. Error messages carry only the status number,
never text from the provider.

Two more transports exist for the three-model agreement experiment (`docs/darwin.md`):
`openaiTransport` (OpenAI's Responses API, reasoning effort low, nothing stored at OpenAI) and
`geminiTransport` (Gemini's generateContent, thinking low). Reasoning and thinking tokens are billed
as output, so they are counted as output. `routedTransport` sends each model id to its provider by
its name (`claude-`, `gpt-`, `gemini-`) and checks every key up front (`ANTHROPIC_API_KEY`,
`OPENAI_API_KEY`, `GEMINI_API_KEY`). The same rules hold: one cap and one ledger for all three, keys
only in headers, only the status number in errors. The transports of the losing version go when
the experiment is decided.

## The cap and the pause
- **Cap**: the hard ceiling. It cannot be changed on a running client. Raising it means building a
  new client with a larger `capUsd`, and **that needs James's yes**.
- **Pause point**: a lower line. When spending reaches it, work stops. A person restarts it with
  `resume(newPauseAtUsd, by, why)`. It needs an explicit number above what is spent and no higher than
  the cap, plus who and why, which go in the ledger. Agents cannot call this on their own.
- **The numbers**: a **$620 cap and pause**. James approved $400 on 2026-11-29 (pause raised from
  $200 to $400 on 2026-12-06), then raised both by $100 to $500 on 2026-12-07 for the Oregon state
  audit's two baseline runs (`docs/state-audit-design.md`); that $100 is for Oregon. On 2026-12-08
  he raised both to $550 so Oregon's second run reads every document Magellan now records (752,
  twice the first run) rather than only the ones Hamilton publishes from. On 2026-12-10 he raised
  both to $620 for Oregon's full third run, to prove #3099 and knox-prompt-14 (#3101). They are
  one pair of exported constants, `APPROVED_CAP_USD` and `APPROVED_PAUSE_AT_USD` in
  `src/model/wrapper.ts`, used by the Magellan, Knox, Darwin and Atlas command lines. The wrapper itself still
  has **no default cap**: the caller must pass `capUsd` and `pauseAtUsd`. Raising either needs
  James's yes.
- **Lifetime, not per run**: the pause and cap are compared with the ledger file's whole total,
  every run before included. A run's own budget (Atlas's cycle budget) is a lower pause point on top.

## Prices
Prices (USD per million input and output tokens, per model id) are passed in by the caller. The
repo and task state no prices, so there is no built-in table and none was invented. A model with no
price throws `UnknownModelError`. Someone must supply real prices from the provider's price list
before the first live call.

## Not built yet
- **A database ledger.** The `SpendLedger` interface has an in-memory version (for tests) and a
  file version (`src/model/file-ledger.ts`, one JSON line per call, with a lock so one run holds it
  at a time), so the cap holds across runs that share the file. A database ledger needs a
  migration, which needs James's yes.
- **Real spend numbers.** Nothing here has called a real model. Costs are from the token counts the
  provider returns, and no actual spend has been measured.
- A `DEFAULT_PRICES` table (see above).
