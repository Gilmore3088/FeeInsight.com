# 2026-12-08: most Oregon sites that refuse Magellan publish their fees to a browser

**Lesson:** "Blocked for automation" rarely means "no published fees". Of the 23 Oregon
institutions with no document after three Magellan runs, 19 published a fee document that a
person's browser opened in minutes; only 4 publish none. A blocked institution is a job for a
person with a browser before it is a "not covered" line. Where Magellan itself fell short on a
site it could read, the miss is a pattern it should learn, listed below.

**What happened:** Oregon's audit universe is 93 institutions (`db2/state-audits/or/`). After
Magellan runs 1 to 3 (2026-12-08), 67 had a real fee document. The rest: 17 sites refused on
their pages (403 or a bot check), 4 never answered (BMO, PenFed and First Tech drop the crawler's
connections; Columbia Community CU answers 429 to every request), 1 had no source found
(Umatilla County FCU) and 1 had only a CRA page (Zions). At James's request, Claude in Chrome
opened each site in his own browser. Every site loaded, OE Federal's Cloudflare check cleared
by itself, and 28 files for 19 institutions were saved to the run's `oregon/supplied/` folder with
a manifest (source address, date, note). Atlas's reader (`loadSuppliedFiles`) reads all 28 with
no failures; 4 are flagged for a person because the source host is the institution's newer
domain (Sunset: sspfcu.com to sunsetcu.com; Zions: tcboregon.com to tcbnw.com, where it trades
as The Commerce Bank Northwest).

**Patterns Magellan missed on sites it could read** (for its next PR; none is bank-specific):
- A fee schedule shown in an embedded PDF viewer: the PDF's address is the viewer's `file=`
  parameter (44 North CU: `pdfjs-viewer-for-elementor/.../viewer.html?file=...44N-Fee-Schedule.pdf`).
- A fee schedule published only as an image linked from an FAQ answer (Umatilla County FCU,
  `fee-schedule.png`).
- A document link with no file name (`/download/<uuid>/`), named only by its Content-Disposition
  header (Columbia Community CU's "Deposit Rate Sheets ... Fee Schedule" PDF).
- A home page whose menu links were not offered to the model as numbered links (Umatilla).
- A home address on file that redirects to a rebranded domain: the new domain is the
  institution's own (Zions/The Commerce Bank Northwest, Sunset).

**How to do it again (the browser method):** open the site's home page first, then fetch the
document from that page and save it with a real click on a link. Chrome drops a script-started
download, and after one drop it blocks further downloads in that tab until it is closed, so use
one download per page load, in a fresh tab. Save a web page as its rendered HTML. Write the
manifest per `db2/src/atlas/supplied.ts` and check it with `loadSuppliedFiles` before a run.

**Guard:** checklist line "Magellan: embedded viewers, image schedules, nameless download links,
unnumbered menu links, rebranded home domains (finding 2026-12-08)" under "Next" in the Oregon
section of `db2/PLAN.md`.
