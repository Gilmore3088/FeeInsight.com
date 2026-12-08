# Magellan: find and fetch each institution's fee sources

Code: `src/magellan/`. Tests beside it (run with `npm test`; they use a fake web and a fake model,
so no real site is fetched and no money is spent). Labels: `docs/sources.md`. Output feeds Rosetta
(`docs/converter.md`).

## One job
For each institution (id, name, home page address, given as data), find its current consumer fee
schedule and its other public fee sources, fetch them, and store each one with its fetch date,
content hash (SHA-256), address, content type and labels. Anything fetched more than 90 days ago is
fetched again.

## Who does what
| Part | Plain code or model | File |
|---|---|---|
| Choosing which links are fee sources, opening pages to look further, and labelling each source (content kind, role, printed date) | the model, through the one capped wrapper | `find.ts`, `prompt.ts` |
| Fetching, robots.txt, refusals, spacing requests, following redirects | plain code | `fetcher.ts`, `robots.ts` |
| Reading links and site maps, ranking links by generic fee words, the format label | plain code | `links.ts` |
| Storing files and rows, one primary per audience, freshness, the review list | plain code | `store.ts` |
| Status and find tier of the institution | plain code, from what was stored | `find.ts` (`finish`) |

Budgets per institution: 6 model calls (`MAX_TURNS`), 25 page and file requests (`MAX_FETCHES`;
robots.txt reads are not counted), 3 site map files, and for the deeper search 6 more site map
files (`MAX_DEEP_SITEMAPS`), 3 pages (`MAX_DEEP_PAGES`) and 20 links shown (`MAX_DEEP_LINKS`),
all inside the same 25 fetches and 6 model calls. The run's spend is held by the wrapper's cap
(`docs/model-wrapper.md`) and a run budget (`--budget-usd`, at most the pause point) set as the wrapper's pause
point. Every call is in the ledger with agent `magellan`.

## How it finds (the tiers in `docs/sources.md`)
1. Fetch the home page and rank its links (anchors, frames, embedded files, and addresses held in
   a `data-href` attribute or an `onclick` handler, read as text and never run) by generic fee
   words ("deposit products", a CRA public file and a service charge schedule count too; a bare
   "schedule" does not). Sign-in, apply, enroll and contact links are never candidates.
2. Read the site maps named in robots.txt, then always the home site's `/sitemap.xml`, since a
   named one may fail, refuse, be partial (news only), be empty or be a soft-404 page. Zipped
   `.xml.gz` ones are opened; one that cannot be opened is noted. Each site map is read once,
   also when two indexes name it. When `/sitemap.xml` redirects to one already read, the redirect
   costs one more request, but the contents are not read again. Addresses with fee words become
   candidates too.
3. The model sees the best 40 candidates, and may open up to 3 pages a turn (a disclosures or
   forms page) to see their text and links, store up to 5 sources a turn, or say done.
4. The deeper search (`deeper.ts`, plain code). When the model is done and no fee schedule is
   stored, and turns are left, plain code looks further on the same site (the home host and its
   subdomains): more site map files (a site map index's own files included), then up to 3
   same-site pages not yet opened, best fee words first, whose links are added (a page the fetch
   budget refused is not counted as opened). Same-site links that say fee, disclosure, deposit
   products or a service or charge schedule as whole words ("feedback" and "coffee" do not
   count) and were never shown go back to the
   model in the same conversation, which stores, opens or says done as before. The model still
   chooses and labels every source; the deeper search only finds links. It fetches through the
   same session, so robots.txt, refusals, spacing, the User-Agent and the fetch budget all hold.
   The run file says what it did (`deeper`: site maps read, pages opened, links shown).

The institution's status is then set in plain code:
| Outcome | `source_status` | `find_tier` |
|---|---|---|
| A consumer or combined fee schedule stored, linked from the home page | `found` | 1 |
| The same, reached by opening pages or from the site map | `found` | 2 |
| Only partial sources (product, FAQ, overdraft, Truth in Savings and so on) | `assembled` | 4 |
| Nothing found | `not_published` | 5 |
| The home host refused; or robots.txt forbids the home page; or nothing was stored and robots.txt forbade an address the model chose | `blocked_for_automation` | none |
| The home page could not be fetched, or the own site went down or busy before a schedule was stored | `not_searched` (searched again next run) | none |

Tier 3 (a real browser) is not built. A page with almost no text without its scripts is labelled
`js_page` and its row says it needs a real browser.

## Labels set on every stored row
The rows have the columns of `source_documents` (migrations 0001 and 0002): `url`, `fetchedAt`,
`contentSha256`, `mimeType`, `storagePath`, `format`, `contentKind`, `role`, `linkStatus`
(`linked` when a page links to it, `unknown` when only the site map lists it), `fetchedVia`
(`plain`), `printedDate`, `clickPath` (for example "home page > Disclosures > Fee Schedule"),
`labelledBy` (the run) and `notes`.
- `format` comes from the file's first bytes and shape, not from the model: a PDF with fonts is
  `text_pdf`, without is `image_pdf`; pages are `web_page`, `js_page`, `tabbed_page` or
  `embedded_viewer`. Rosetta still checks the first bytes against the label.
- `contentKind` comes from the model; an unknown label becomes `other`.
- Magellan looks for every fee source: the consumer and the business fee schedule, and every page
  or file that states a fee (James, 2026-12-08). At most one `primary` per audience: the current
  consumer schedule and the current business schedule, or one combined schedule for both. Only a
  fee schedule can be primary. A second schedule for an audience already taken is kept as
  `supporting`, with a note. Hamilton publishes from the primaries, or from every page when there
  are none (`docs/hamilton.md`, "Schedules first"). `out_of_scope` material is kept
  with role `out_of_scope`, so it is not fetched again.
- The same file reached by two links in one search is stored once. A file stored before and found
  again takes the role it is given now, so an old `superseded` row only comes back if labelled so.
- A page or file that asks not to be indexed (`noindex` or `none` in an `X-Robots-Tag` header or a
  robots meta tag, for every crawler or for ours by name) is not stored, on a find or a re-fetch;
  the report says so. A page that says `nofollow` (or `none`) gives no links to follow.

## Being a polite, honest visitor
- **User-Agent**: `FeeInsightDB2-Magellan/1.0 (fee schedule research; public pages only; obeys
  robots.txt; contact <contact>)`. The contact is required (`--contact`), so the address is not
  kept in code.
- **robots.txt** is read once per host before any page of it. The group that names
  `FeeInsightDB2-Magellan` exactly (any case) is used, else the `*` group; longest rule wins, a tie
  goes to Allow. Lines may end in CR, LF or both. Redirects of robots.txt are followed (at most 5)
  and the file they end at is used. Each hop's host is checked against hosts already refused or
  busy in the run, and a refusal or outage on a hop is recorded under that hop's host. A chain
  ending in a 4xx, a plain 401 or 403 included, means the file could not be read, so no rules
  apply (RFC 9309; James, 2026-12-08): the page itself then answers, and a 401 or 403 there is a
  refusal. A bot challenge header or a captcha page on any robots.txt hop is a refusal. No answer, a 5xx, a 429 ("too many
  requests": come back later), a loop or a redirect to nothing means nothing on that host is
  fetched in the run. A Crawl-delay over 60 seconds is treated as a refusal.
- **A refusal** is a 401 or 403, a bot challenge header (`cf-mitigated`,
  `x-amzn-waf-action`), or a short page asking to prove the visitor is human ("captcha", "verify
  you are human"). Weaker words ("access denied", "unusual traffic") count only on a page that did
  not answer 200. The notes name the host. Every host that refuses is kept in `state.json`
  (`refusedHosts`: the host, when, which institution met it, and the reason) and is never asked
  again, in this run or any later one. That includes a host met only as a robots.txt redirect hop.
  A host an older run stored for a 429, or for a 401 or 403 on robots.txt, is not a refusal and is
  asked again (`magellan-find-3`); if it now refuses, the new refusal replaces the old entry. A
  robots.txt redirect hop on another host stored its own plain refusal, which stands (the safe
  side: the stored words cannot tell a robots.txt 403 from a page 403, so a person supplies those
  sources). A robots.txt refusal (a bot challenge) is now stored with its "robots.txt at <host>:"
  wording, and a hop to a host that refused its page reads "redirects to <host>, which refused: …",
so that ambiguity does not arise again. A host whose stored reason no longer stands and that now
refuses is saved again, even when it is met through an earlier refusal in the run. A stored entry stays with the institution that met it:
  the same host seen again while another institution runs is not rewritten. Documents an older run
  marked refused for those reasons stay marked until a new search stores them again.
  - Only the **home host** speaks for the institution (`homeHosts`: the configured home page's
    host and where the home page landed, without "www."). A landing host on the same registrable
    domain is kept across runs. A landing host on another domain counts as home for that run only
    and is never kept, so a redirect elsewhere cannot widen later searches. When it refuses, or anything on the way to the home
    page does, all work on the institution stops and it is marked `blocked_for_automation`. Later
    runs skip it: a person clears it by supplying the source by hand (Atlas's `--supplied-files`,
    `docs/atlas.md`). Nothing is retried around a refusal.
  - When any other host refuses, a subdomain of the home site included (a `b-dev.` or `docs.`
    host whose robots.txt answers 403, say): during a search, only that source is skipped, with a
    note, and the host is never asked again; during a re-fetch (a stored source's host, or a
    redirect elsewhere), the row is marked with the host and time (`refusedHost`, `refusedAt`), is
    never fetched again, and the institution goes on the review list (`source_host_refused`). A
    search that keeps nothing because other hosts refused is also listed as `source_host_refused`
    (`refusedElsewhere`), not as not published. So nothing is fetched from a host that said no,
    and the person sees every such source on the review list.
  - This replaces the broad own-host test of #3046 (any host the institution was seen on, its
    subdomains and stored sources' hosts included, blocked the whole institution). The end-to-end
    study of 2026-12-01 found it blocked Texas Capital Bank because a development subdomain's
    robots.txt answered 403 while the home page loaded fine. `seenHosts` is still kept as memory.
- **Busy or down**: a 5xx or no answer leaves that host alone for the rest of the run. It is not a
  refusal and blocks nothing; stored rows are left as they are and the next run tries again. An
  institution whose own site is down or busy three runs in a row (`busyRuns`) goes on the review
  list (`site_down_or_busy`); a busy subdomain or other host only skips its source. A stale
  source on a host other than the home host that is busy, or
  that robots.txt now forbids, is counted per row (`unavailableRuns`); after three runs in a row it
  is no longer retried and the institution goes on the review list (`source_host_unavailable`). A
  successful fetch starts the count over.
- **Spacing**: at least 2 seconds between requests to one host, or the Crawl-delay when longer,
  counted from the robots.txt request too. Institutions are visited one at a time.
- **Only GET**, no cookies, no forms, no sign-in. An address carrying a user name or password is
  not fetched. Redirects are followed by hand (at most 5), and each new host's robots.txt is obeyed.
  Files over 25 MB are not stored; the limit holds while reading, even with no stated length.

## Freshness
| State | What a run does |
|---|---|
| Never searched | Find |
| `found` or `assembled`, every source fetched within 90 days | Nothing |
| A source fetched over 90 days ago | Re-fetch each such source; fresher ones are left alone. Same bytes: the fetch date moves on. New bytes: a new row with the labels carried over, the old row `superseded`. Only a source the site says is gone (404, 410), or that now says noindex, is marked `superseded`, and the institution is searched again. A refusal by a host the institution was seen on blocks it; by an unrelated host, marks the row (see above). Anything else (busy, forbidden, out of fetch budget) leaves the row as it is, noted, and the next run tries again. No model call unless it is searched again. |
| `not_published`, checked within 90 days | Nothing; after 90 days, find again |
| `blocked_for_automation` | Nothing until a person clears it, under the same find method |
| Any status, last searched by a different find method | Find again, whatever the date: a new method may reach what the last one missed and label sources differently (magellan-prompt-3 looks for the business schedule too, and re-labels what it finds again). The run report says which method it replaced |

Each search stamps the institution with its find method, `findMethod` in `state.json`: the prompt
version and the search code version (`MAGELLAN_FIND_METHOD` in `src/magellan/find.ts`, for example
`magellan-prompt-2 magellan-find-3`). Bump `MAGELLAN_FIND_VERSION` when a change to the search code
could reach a source the last search missed. An institution with a fee schedule `found` is not
searched again for a new method; it stays on the 90-day rule, since the method only changes a
search that found none. A search that finds the same file again keeps the same row (same content
hash), so nothing is copied. A state saved before methods were stamped counts as a different method.

What a search again can and cannot reach:
- An institution blocked because its **own home host** refused (in `refusedHosts`) is not asked
  again: the search stops at once, with no fetch and no model call, and it stays blocked. A
  refusal is respected under every method; a person supplies the source.
- An institution blocked by **another host** (a redirect or document host that refused) or by
  **robots.txt** gets a real new attempt: the home host is asked again, and robots.txt is read again.
- A search again that keeps nothing usable, short of the site saying no (a refusal, or robots.txt
  disallowing the home page), leaves the earlier sources current, and the status stays `found` or
  `assembled` (tier 4 when no main schedule is left), so they stay on the 90-day refresh. An earlier
  source does not count when its host has refused in any run (the row is marked refused) or
  robots.txt now forbids it (the row is superseded); with none left, the search's own outcome
  stands (blocked, not published, or on the review list for a refusing host).
- A search cut short (the home page or the site down or busy) does not stamp the new method, so
  the next run tries it again.
- Each institution's report gives the visit as a short kind (`find`, `refind`, `refresh`,
  `refresh_then_find`) and the reason in `visitReason`.

`findMethod`, `seenHosts`, `homeHosts`, `busyRuns`, `refusedHost`, `refusedAt`, `unavailableRuns`, `storedInRun`, `refusedElsewhere` and `refusedHosts` are Magellan's memory in `state.json`, not
database columns; the loader will put them in the notes.

## Nothing dropped silently
Every request is in the run file with its address, status and outcome. The state, the review list
and the run file are written together after every institution. Every failed or forbidden
fetch is in that institution's `problems`. Blocked and not published institutions are on the review
list with the reason and what was checked. An institution the run did not finish, or did not reach
because the spend cap stopped it, is listed with the reason and keeps no status, so the next run
searches it.

## Run it
```
node src/magellan/cli.ts --institutions <list.json> --out out/magellan --ledger out/ledger.jsonl \
  --contact <operator email or web address> --model <id> --input-price <usd per million> \
  --output-price <usd per million> --budget-usd <n>
```
`list.json` is `[{ "id": 1, "name": "...", "homeUrl": "https://..." }]`. `ANTHROPIC_API_KEY` is read
from the environment. `out/` is gitignored. It writes:
- `out/magellan/state.json`: the `source_documents` rows and the source columns of `institutions`.
- `out/magellan/files/<sha256>.<ext>`: each file, once.
- `out/magellan/review-list.json`: what the `source_review_list` view shows, plus `site_down_or_busy`, `source_host_refused` and `source_host_unavailable`.
- `out/magellan/runs/<run id>.json`: what happened to each institution, the spend, and every request.

To read a stored file: `node src/rosetta/convert-cli.ts out/magellan/<storagePath> <format>`.

## Not built yet
- Loading `state.json` into the DB2 database. The rows already fit the existing tables, so no
  migration is needed; the loader waits on access to the DB2 project.
- Tier 3, a real browser for pages built by scripts.
- No real site has been fetched and no model money spent: the find rate is unknown.
