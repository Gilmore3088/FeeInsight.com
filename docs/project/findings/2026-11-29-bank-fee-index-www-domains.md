# 2026-11-29: the www names of the Bank Fee Index domains had no certificate

**Lesson:** A domain's DNS pointing at Vercel is not enough: every name visitors type, `www.`
included, must also be added to the Vercel project, or the browser shows a certificate error
before any redirect can run.

**What happened:** In a domain audit (Nov 29), `www.bankfeeindex.com` and
`www.thebankfeeindex.com` both had a `www` CNAME to `cname.vercel-dns.com` at GoDaddy, but neither
name was on the `feeschedule-hub` project, so Chrome showed "Privacy error" on both. The bare
domains and `www.feeinsight.com` were fine. The same audit found the bare Bank Fee Index domain
landed on the homepage, a pitch to institutions, rather than on the data.

**Fix:** both www names are added to the project in Vercel (Production, no Vercel-level redirect,
so the proxy handles them). `src/proxy.ts` matches the Bank Fee Index hosts exactly, with or
without `www.`, keeps the path for every request, and sends the bare domain to the national index
(`/research/national-fee-index?utm_source=bankfeeindex&utm_medium=domain`). `/national` is a short
redirect to the same page for marketing links.

**Guard:** `src/proxy.test.ts` (every Bank Fee Index host, www included, redirects with its path;
the bare domain lands on the national index; feeinsight.com is untouched).

**Not proven:** the live redirects showed a 302 in one outside fetch on Nov 29 while the proxy
returns 301; check the live status after this deploys.
