# 2026-12-16: links prefetched pages that render on every request, so bots made Vercel render them for nobody

**What happened:** the Vercel bill for Nov 5 to Dec 4 came to $526 before tax, against about $175
the cycle before, and the Dec 14 usage email showed function invocations up 249% on the same point
of the last cycle (7.61M). Vercel's function metrics for Dec 9 to 15 put `/fees` first with about
712,000 invocations, then `/login` (174,000), `/submit-fees` (117,000) and `/institution/[id]`
(83,000). Over Dec 14 and 15, `/fees.rsc` had about 175,000 cache misses and `/login.rsc` about
89,000. The site served about a million requests a day with no bot label, against about 1,400 Web
Analytics events a day, so nearly all of those renders were for automated visitors.

**Cause:** `/fees`, `/login`, `/register` and `/submit-fees` render on every request
(`force-dynamic`, or they read `searchParams`). A Next `<Link>` prefetches its page when the link
scrolls into view, and for a page that renders on every request that prefetch is a full server
render that nothing caches. The header's "Sign in", the "Correct a fee source" and "Work here?"
links on every institution page (each with its own query string), and the index links in the fee
category, city, research and guide pages all prefetched, so every page a crawler loaded rendered
one to three of these pages again, for a visitor who never clicked. How many of the renders came
from prefetch and how many from direct visits is not split in the metrics; the `.rsc` misses are
the prefetch share.

**Fix:** `src/lib/link-prefetch.ts` lists the pages that render on every request. Every `<Link>`
to one of them with a fixed href sets `prefetch={false}`, and the header and phone menus pass
their links through `prefetchFor(href)`. The pages still load in full on a click; the first click
may take a moment longer. Admin and Pro pages are left as they were.

**Lesson:** a `<Link>` to a page that renders on every request sets `prefetch={false}`. Prefetch
only pays for itself on a cached page; on a dynamic one each link in view is a paid render, and
crawlers put every link in view.

**Guard:** `src/lib/link-prefetch.test.ts` (fails on any public `<Link>` with a fixed href to one of these pages and no `prefetch` prop)
