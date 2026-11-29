# Where DB2 stands

The plan of record is the Claude Doc "State of FeeInsight" (consultant-grade bar and phases).
This file is the running log, so any session can pick up from here. Keep it short.

## The bar (all seven, two weekly runs in a row)
Precision >= 97% and recall >= 85% on the sealed key; sealed key of >= 30 random institutions with
>= 20% checked by a person; every fee with a stored document, exact quote and fetch date; every
published fee from a document fetched in the last 90 days; >= 90% of a defined universe covered;
no weekly precision drop of more than 1 point.

## Milestones
| # | Milestone | Done when | State |
|---|---|---|---|
| 1 | The yardstick | `npm run score` prints precision, recall, coverage; sealed key drafted; DB1 baseline written down | built on branch claude/m1-yardstick; PR waits on James |
| 2 | Fee reader, one family | overdraft, NSF and monthly maintenance read end to end, >= 97% precision on the sealed key | reader built on branch db2/m2-knox-reader; not yet run (see below) |
| 3 | All core families | >= 97% precision, >= 85% recall on the sealed key | |
| 4 | Scale and freshness | >= 90% of the universe, nothing older than 90 days | |
| 5 | Cutover | the site reads DB2 and the score stays above the gate | needs James |

## Baselines (DB1's live fees, published_fee_catalog, copied 2026-11-21)
| Key | Precision | Recall | Coverage |
|---|---|---|---|
| Practice key (DB1's 62 confirmed institutions, 2,147 scored lines) | 70.3% (68.2 to 72.4) | 59.2% (57.1 to 61.3) | 100% |
| Sealed key `key-2026-11-21` (30 random institutions, 1,456 scored lines; not yet confirmed by a person) | 87.9% (85.4 to 90.0) | 46.4% (43.9 to 49.0) | 100% |

## Where DB1 loses accuracy (2026-11-21 review)
Traced on the practice key: of 2,305 key fees, 64.7% are live at the right price. Losses: 9.6% thrown out by verification, 9.6% shown only at another price for the same fee type (no product or tier identity), 6.2% filed under the wrong fee type, 5% percentage fees kept off the site, 3.0% taken down after going live, 3.4% never read, about 1% not in stored text. Full write-up: the Claude Doc "How the FeeInsight pipeline works and where it loses accuracy". DB2 must carry product and tier identity, keep percentage fees, and never drop a quoted fee silently.

## Milestone 2: Knox's reader (2026-11-29, branch db2/m2-knox-reader)
Built in `src/knox/` (311 non-test lines): a model with one job (`prompt.ts`), its own plain-code
tools (`tools.ts`: pick the lines that mention the three families, search the text, run the quote
check), a budget of 5 model calls per document, and every call through the wrapper with a $400 cap
and a $200 pause (approved by James 2026-11-29). Text comes from Rosetta (`storedTextSource`).
Knox hands in fees; the quote check answers; Knox fixes or drops what it rejects. Only fees that
pass are kept (status `checked`), in the `FeeLine` shape; rejected ones are listed in a report
file, never dropped silently. Percent fees stay rate fees; product, audience and conditions are
carried. `src/model/file-ledger.ts` keeps spending in a file so the cap holds across runs.

Run: `node src/knox/cli.ts --texts <texts.json> --out out/knox-fees.json --ledger out/ledger.jsonl
--model <id> --input-price <n> --output-price <n> --budget-usd <n>`, then
`npm run score -- --key <practice key> --fees out/knox-fees.json`. `out/` is gitignored.
`texts.json` maps a stored text id to `{ institutionId, text, pageStarts }`.

**Practice-key score: not run yet.** The session that built Knox was refused read access to DB1 by
its permission settings, so it could not build the practice key or the texts file, and it made no
model calls (spend $0.00). No precision, recall or coverage is claimed. Next: a session with DB1
read access builds the practice key and texts file, runs Knox, scores it, and iterates on the
practice key only. The practice key holds every fee family, so recall against it will be low by
design; recall on the three families needs the key narrowed to them.

## Waiting on James
- Check 20% of the sealed key (6 institutions) so it can be sealed.
- Allow a session to read DB1 (read-only psql) and use the API key, so Knox can be run and scored on
  the practice key.
- Access to the DB2 Supabase project: the connector here sees only DB1's project.
- Freeze of DB1 (auto-merge, lanes, feature work): a change to the live system, so his call.
