import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRobots } from './robots.ts';
import { createFetcher, MIN_GAP_MS, nodeHttpGet, PRODUCT_TOKEN, refusalReason, userAgent } from './fetcher.ts';
import { extractLinks, feeScore, formatOf, isSitemapIndex, noindexReason, robotsDirective, sitemapUrls } from './links.ts';
import { fakeWeb, PDF_WITH_TEXT, type Page } from './fakes.test.ts';

const SITE = 'https://example.test';
const UA = userAgent('ops@example.test');
const fetcherFor = (web: ReturnType<typeof fakeWeb>) => createFetcher({ http: web.http, userAgent: UA, now: web.now, sleep: web.sleep });

// ---------- robots.txt ----------

test('robots: the longest rule wins, a tie goes to Allow, and * and $ work', () => {
  const r = parseRobots('User-agent: *\nDisallow: /private\nAllow: /private/fees\nDisallow: /*.pdf$\nAllow: /docs/*.pdf$', PRODUCT_TOKEN);
  assert.equal(r.allows('/private/x'), false);
  assert.equal(r.allows('/private/fees.html'), true);
  assert.equal(r.allows('/a/b.pdf'), false);
  assert.equal(r.allows('/a/b.pdf?x=1'), true);
  assert.equal(r.allows('/docs/fees.pdf'), true);
  assert.equal(r.allows('/robots.txt'), true);
});

test('robots: a group naming our crawler is used instead of the * group', () => {
  const text = 'User-agent: *\nAllow: /\n\nUser-agent: feeinsightdb2-magellan\nDisallow: /\nCrawl-delay: 5\nSitemap: https://example.test/sm.xml';
  const r = parseRobots(text, PRODUCT_TOKEN);
  assert.equal(r.allows('/fees'), false);
  assert.equal(r.crawlDelaySec, 5);
  assert.deepEqual(r.sitemaps, ['https://example.test/sm.xml']);
  assert.equal(parseRobots('User-agent: otherbot\nDisallow: /', PRODUCT_TOKEN).allows('/fees'), true);
});

test('robots: several agents can share one group, and comments are ignored', () => {
  const r = parseRobots('User-agent: a\nUser-agent: *\nDisallow: /x # no\n', PRODUCT_TOKEN);
  assert.equal(r.allows('/x/y'), false);
  assert.equal(r.allows('/y'), true);
});

// ---------- the fetcher ----------

test('every request names the crawler honestly, with a contact; no contact, no User-Agent', async () => {
  const web = fakeWeb({ [`${SITE}/`]: 'home' });
  await fetcherFor(web).get(`${SITE}/`);
  assert.ok(web.requests.every((r) => r.headers['user-agent'] === UA));
  assert.match(UA, /FeeInsightDB2-Magellan\/1\.0 .*robots\.txt.*ops@example\.test/);
  assert.throws(() => userAgent('  '));
});

test('robots.txt is read first, once per host, and a disallowed address is never requested', async () => {
  const web = fakeWeb({ [`${SITE}/robots.txt`]: 'User-agent: *\nDisallow: /secret', [`${SITE}/ok`]: 'fine' });
  const f = fetcherFor(web);
  assert.equal((await f.get(`${SITE}/secret/fees.pdf`)).kind, 'disallowed');
  assert.equal((await f.get(`${SITE}/ok`)).kind, 'ok');
  assert.deepEqual(web.paths(), [`${SITE}/robots.txt`, `${SITE}/ok`]);
});

test('a 403 is a refusal, and the host is never asked again in the run', async () => {
  const web = fakeWeb({ [`${SITE}/a`]: { status: 403 }, [`${SITE}/b`]: 'b' });
  const f = fetcherFor(web);
  assert.equal((await f.get(`${SITE}/a`)).kind, 'refused');
  const again = await f.get(`${SITE}/b`);
  assert.equal(again.kind, 'refused');
  assert.ok(!web.paths().includes(`${SITE}/b`));
});

test('a bot check page or a challenged robots.txt is a refusal; a plain 401 or 403 robots.txt is no rules', async () => {
  const challenge = { status: 503, headers: { 'content-type': 'text/html' }, body: Buffer.from('<p>Please complete the CAPTCHA</p>') };
  assert.match(refusalReason(challenge)!, /bot check/);
  assert.equal(refusalReason({ status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('<p>Fees</p>') }), null);
  const web = fakeWeb({ [`${SITE}/robots.txt`]: { status: 401, headers: { 'cf-mitigated': 'challenge' } }, [`${SITE}/`]: 'home' });
  const r = await fetcherFor(web).get(`${SITE}/`);
  assert.equal(r.kind, 'refused');
  assert.deepEqual(web.paths(), [`${SITE}/robots.txt`]);
  for (const status of [401, 403]) {
    const open = fakeWeb({ [`${SITE}/robots.txt`]: { status }, [`${SITE}/`]: 'home' });
    assert.equal((await fetcherFor(open).get(`${SITE}/`)).kind, 'ok', `RFC 9309: a ${status} robots.txt is no rules`);
    const captcha = fakeWeb({ [`${SITE}/robots.txt`]: { status, headers: { 'content-type': 'text/html' }, body: Buffer.from('<p>Please verify you are human (captcha)</p>') }, [`${SITE}/`]: 'home' });
    assert.equal((await fetcherFor(captcha).get(`${SITE}/`)).kind, 'refused', `a ${status} captcha page on robots.txt refuses`);
    const shut = fakeWeb({ [`${SITE}/robots.txt`]: { status }, [`${SITE}/`]: { status: 403 } });
    assert.equal((await fetcherFor(shut).get(`${SITE}/`)).kind, 'refused', 'the page itself answering 403 still refuses');
  }
});

test('robots.txt that cannot be read (5xx) means nothing on the host is fetched; a 404 means no rules', async () => {
  const down = fakeWeb({ [`${SITE}/robots.txt`]: { status: 500 }, [`${SITE}/`]: 'home' });
  assert.equal((await fetcherFor(down).get(`${SITE}/`)).kind, 'busy');
  assert.deepEqual(down.paths(), [`${SITE}/robots.txt`]);
  const none = fakeWeb({ [`${SITE}/`]: 'home' });
  assert.equal((await fetcherFor(none).get(`${SITE}/`)).kind, 'ok');
});

test('robots: lines split on CR alone too, and a group must name our token exactly', () => {
  assert.equal(parseRobots('User-agent: *\rDisallow: /x', PRODUCT_TOKEN).allows('/x'), false);
  assert.equal(parseRobots('User-agent: a\nDisallow: /', PRODUCT_TOKEN).allows('/fees'), true, '"a" is not our token');
  assert.equal(parseRobots('User-agent: magellan\nDisallow: /', PRODUCT_TOKEN).allows('/fees'), true, 'part of the token is not the token');
  assert.equal(parseRobots('User-agent: FEEINSIGHTDB2-MAGELLAN/2\nDisallow: /', PRODUCT_TOKEN).allows('/fees'), false);
});

test('robots.txt redirects are followed: same host, and to another host whose file says Disallow: /', async () => {
  const same = fakeWeb({
    [`${SITE}/robots.txt`]: { status: 301, headers: { location: '/real-robots.txt' } },
    [`${SITE}/real-robots.txt`]: 'User-agent: *\nDisallow: /fees', [`${SITE}/fees`]: 'fees', [`${SITE}/ok`]: 'ok',
  });
  const f = fetcherFor(same);
  assert.equal((await f.get(`${SITE}/fees`)).kind, 'disallowed');
  assert.equal((await f.get(`${SITE}/ok`)).kind, 'ok');
  const cross = fakeWeb({
    [`${SITE}/robots.txt`]: { status: 302, headers: { location: 'https://cdn.test/robots.txt' } },
    'https://cdn.test/robots.txt': 'User-agent: *\nDisallow: /', [`${SITE}/`]: 'home',
  });
  assert.equal((await fetcherFor(cross).get(`${SITE}/`)).kind, 'disallowed');
  assert.ok(!cross.paths().includes(`${SITE}/`));
});

test('a robots.txt redirect chain: a 4xx at the end means no rules; a 5xx or a loop means nothing is fetched', async () => {
  const missing = fakeWeb({ [`${SITE}/robots.txt`]: { status: 301, headers: { location: '/gone.txt' } }, [`${SITE}/`]: 'home' });
  assert.equal((await fetcherFor(missing).get(`${SITE}/`)).kind, 'ok', 'RFC 9309: a 4xx is no file');
  const down = fakeWeb({ [`${SITE}/robots.txt`]: { status: 301, headers: { location: '/r.txt' } }, [`${SITE}/r.txt`]: { status: 503 }, [`${SITE}/`]: 'home' });
  assert.equal((await fetcherFor(down).get(`${SITE}/`)).kind, 'busy');
  assert.ok(!down.paths().includes(`${SITE}/`));
  const loop = fakeWeb({ [`${SITE}/robots.txt`]: { status: 301, headers: { location: '/robots.txt' } }, [`${SITE}/`]: 'home' });
  assert.equal((await fetcherFor(loop).get(`${SITE}/`)).kind, 'busy');
  for (const status of [401, 403]) {
    const hop = fakeWeb({ [`${SITE}/robots.txt`]: { status: 301, headers: { location: 'https://waf.test/r' } }, 'https://waf.test/r': { status }, [`${SITE}/`]: 'home' });
    assert.equal((await fetcherFor(hop).get(`${SITE}/`)).kind, 'ok', `a plain ${status} ending a robots.txt chain is no rules`);
  }
  const challenged = fakeWeb({ [`${SITE}/robots.txt`]: { status: 301, headers: { location: 'https://waf.test/r' } },
    'https://waf.test/r': { status: 403, headers: { 'x-amzn-waf-action': 'captcha' } } });
  assert.equal((await fetcherFor(challenged).get(`${SITE}/`)).kind, 'refused', 'a challenge on a hop is a refusal');
});

test('a robots.txt redirect to a host already refused in the run is not asked again, and is a refusal', async () => {
  const web = fakeWeb({ 'https://waf.test/a': { status: 403 }, [`${SITE}/robots.txt`]: { status: 302, headers: { location: 'https://waf.test/robots.txt' } }, [`${SITE}/`]: 'home' });
  const f = fetcherFor(web);
  assert.equal((await f.get('https://waf.test/a')).kind, 'refused');
  const before = web.requests.length;
  assert.equal((await f.get(`${SITE}/`)).kind, 'refused');
  assert.deepEqual(web.paths().slice(before), [`${SITE}/robots.txt`], 'the refused hop host is not asked');
});

test('a robots.txt redirect to a busy host is not asked again; a refusal or outage on a hop is kept under the hop host', async () => {
  const web = fakeWeb({ 'https://down.test/x': { status: 500 }, [`${SITE}/robots.txt`]: { status: 302, headers: { location: 'https://down.test/robots.txt' } },
    'https://other.test/robots.txt': { status: 302, headers: { location: 'https://deny.test/robots.txt' } }, 'https://deny.test/robots.txt': { status: 403, headers: { 'cf-mitigated': 'challenge' } },
    'https://deny.test/page': 'page' });
  const f = fetcherFor(web);
  assert.equal((await f.get('https://down.test/x')).kind, 'busy');
  const before = web.requests.length;
  assert.equal((await f.get(`${SITE}/`)).kind, 'busy');
  assert.deepEqual(web.paths().slice(before), [`${SITE}/robots.txt`]);
  assert.equal((await f.get('https://other.test/')).kind, 'refused');
  assert.equal(f.refusedHosts.has('deny.test'), true);
  const n = web.requests.length;
  assert.equal((await f.get('https://deny.test/page')).kind, 'refused');
  assert.equal(web.requests.length, n, 'the hop host is not asked again');
});

test('nofollow is read from a robots meta tag or the X-Robots-Tag header', () => {
  const body = Buffer.from('<meta name="robots" content="nofollow"><a href="/fees">Fees</a>');
  assert.ok(robotsDirective('nofollow', {}, body, PRODUCT_TOKEN, true));
  assert.ok(robotsDirective('nofollow', { 'x-robots-tag': 'none' }, Buffer.from(''), PRODUCT_TOKEN, false));
  assert.equal(robotsDirective('nofollow', {}, Buffer.from('<meta name="robots" content="noindex">'), PRODUCT_TOKEN, true), null);
});

test('429 is busy, not a refusal: the host is asked again next run', async () => {
  const web = fakeWeb({ [`${SITE}/a`]: { status: 429 } });
  assert.equal((await fetcherFor(web).get(`${SITE}/a`)).kind, 'busy');
  const robots = fakeWeb({ [`${SITE}/robots.txt`]: { status: 429 }, [`${SITE}/`]: 'home' });
  assert.equal((await fetcherFor(robots).get(`${SITE}/`)).kind, 'busy');
  const challenged = fakeWeb({ [`${SITE}/a`]: { status: 429, headers: { 'cf-mitigated': 'challenge' } } });
  assert.equal((await fetcherFor(challenged).get(`${SITE}/a`)).kind, 'refused', 'a bot challenge still refuses');
});

test('401 and bot challenge headers are refusals', async () => {
  const pages: Page[] = [{ status: 401 }, { headers: { 'cf-mitigated': 'challenge' } }, { status: 405, headers: { 'x-amzn-waf-action': 'captcha' } }];
  for (const page of pages) {
    const web = fakeWeb({ [`${SITE}/a`]: page });
    assert.equal((await fetcherFor(web).get(`${SITE}/a`)).kind, 'refused', JSON.stringify(page));
  }
});

test('weak block words refuse only on a page that did not answer 200', () => {
  const page = (status: number) => ({ status, headers: { 'content-type': 'text/html' }, body: Buffer.from('<p>Access denied</p>') });
  assert.equal(refusalReason(page(200)), null);
  assert.match(refusalReason(page(406))!, /bot check/);
});

test('a 5xx or no answer is busy: the host is left alone for the run; a 404 or 410 is gone', async () => {
  const web = fakeWeb({ [`${SITE}/a`]: { status: 502 }, [`${SITE}/b`]: 'b', 'https://x.test/old': { status: 410 } });
  const f = fetcherFor(web);
  assert.equal((await f.get(`${SITE}/a`)).kind, 'busy');
  assert.equal((await f.get(`${SITE}/b`)).kind, 'busy');
  assert.ok(!web.paths().includes(`${SITE}/b`));
  assert.equal((await f.get('https://x.test/old')).kind, 'gone');
  const silent = createFetcher({ http: async () => { throw new Error('timeout'); }, userAgent: UA, now: () => 0, sleep: async () => {} });
  assert.equal((await silent.get(`${SITE}/`)).kind, 'busy');
});

test('the Crawl-delay holds for the first page after robots.txt too', async () => {
  const web = fakeWeb({ [`${SITE}/robots.txt`]: 'User-agent: *\nCrawl-delay: 9', [`${SITE}/a`]: 'a' });
  await fetcherFor(web).get(`${SITE}/a`);
  assert.ok(web.requests[1].at - web.requests[0].at >= 9000);
});

test('a refusal on another host in the middle of a redirect names that host', async () => {
  const web = fakeWeb({ [`${SITE}/doc`]: { status: 302, headers: { location: 'https://docs.test/f.pdf' } }, 'https://docs.test/f.pdf': { status: 403 } });
  const r = await fetcherFor(web).get(`${SITE}/doc`);
  assert.equal(r.kind, 'refused');
  assert.equal(r.kind === 'refused' && r.host, 'docs.test');
});

test('the real HTTP layer stops reading at the size limit when no length is given', async () => {
  const realFetch = globalThis.fetch;
  let pulled = 0;
  const big = new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(1024 * 1024)); } });
  globalThis.fetch = (async () => new Response(big, { status: 200 })) as typeof fetch;
  try {
    const res = await nodeHttpGet()(`${SITE}/huge.pdf`, {});
    assert.equal(res.tooLarge, true);
    assert.equal(res.body.length, 0);
    assert.ok(pulled < 40, `read ${pulled} MB`);
  } finally { globalThis.fetch = realFetch; }
  const web = fakeWeb({});
  const f = createFetcher({ http: async (u) => (u.endsWith('.pdf') ? { status: 200, headers: {}, body: Buffer.alloc(0), tooLarge: true } : { status: 404, headers: {}, body: Buffer.alloc(0) }), userAgent: UA, now: web.now, sleep: web.sleep });
  assert.equal((await f.get(`${SITE}/huge.pdf`)).kind, 'failed');
});

test('noindex in a header or a robots meta tag, for all crawlers or ours, says do not keep', () => {
  const html = (meta: string) => Buffer.from(`<html><head>${meta}</head></html>`);
  assert.match(noindexReason({ 'x-robots-tag': 'noindex' }, Buffer.from(''), PRODUCT_TOKEN, false)!, /X-Robots-Tag/);
  assert.equal(noindexReason({ 'x-robots-tag': 'otherbot: noindex' }, Buffer.from(''), PRODUCT_TOKEN, false), null);
  assert.ok(noindexReason({}, html('<meta name="robots" content="none">'), PRODUCT_TOKEN, true));
  assert.ok(noindexReason({}, html('<meta name="FeeInsightDB2-Magellan" content="noindex, nofollow">'), PRODUCT_TOKEN, true));
  assert.equal(noindexReason({}, html('<meta name="robots" content="nofollow">'), PRODUCT_TOKEN, true), null);
});

test('a very long Crawl-delay is treated as a refusal', async () => {
  const web = fakeWeb({ [`${SITE}/robots.txt`]: 'User-agent: *\nCrawl-delay: 3600', [`${SITE}/`]: 'home' });
  assert.equal((await fetcherFor(web).get(`${SITE}/`)).kind, 'refused');
});

test('requests to one host are spaced by the gap, or the Crawl-delay when longer', async () => {
  const web = fakeWeb({ [`${SITE}/robots.txt`]: 'User-agent: *\nCrawl-delay: 5', [`${SITE}/a`]: 'a', [`${SITE}/b`]: 'b', 'https://other.test/c': 'c' });
  const f = fetcherFor(web);
  await f.get(`${SITE}/a`);
  await f.get(`${SITE}/b`);
  await f.get('https://other.test/c');
  const at = Object.fromEntries(web.requests.map((r) => [r.url, r.at]));
  assert.ok(at[`${SITE}/a`] - at[`${SITE}/robots.txt`] >= MIN_GAP_MS);
  assert.ok(at[`${SITE}/b`] - at[`${SITE}/a`] >= 5000);
  assert.ok(at['https://other.test/robots.txt'] - at[`${SITE}/b`] < MIN_GAP_MS, 'another host does not wait');
});

test('redirects are followed by hand, and the new host\'s robots.txt is obeyed', async () => {
  const web = fakeWeb({
    [`${SITE}/fees`]: { status: 301, headers: { location: 'https://files.test/fees.pdf' } },
    'https://files.test/robots.txt': 'User-agent: *\nDisallow: /',
  });
  const r = await fetcherFor(web).get(`${SITE}/fees`);
  assert.equal(r.kind, 'disallowed');
  assert.ok(!web.paths().includes('https://files.test/fees.pdf'));
});

test('an address with a user name or password in it is never fetched', async () => {
  const web = fakeWeb({});
  assert.equal((await fetcherFor(web).get('https://user:pw@example.test/')).kind, 'failed');
  assert.equal(web.requests.length, 0);
});

// ---------- links and labels ----------

test('links: anchors and embedded files are read, made absolute, and non-web links skipped', () => {
  const html = `<a href="/fees/schedule.pdf">Fee <b>Schedule</b></a><a href="mailto:x@y">mail</a>
    <a href="javascript:void(0)">js</a><a href='disclosures.html#top'>Disclosures</a><iframe src="/viewer/doc.pdf"></iframe>`;
  const links = extractLinks(html, `${SITE}/about/`);
  assert.deepEqual(links.map((l) => l.url), [`${SITE}/fees/schedule.pdf`, `${SITE}/about/disclosures.html`, `${SITE}/viewer/doc.pdf`]);
  assert.equal(links[0].text, 'Fee Schedule');
});

test('links: fee words rank high; sign-in and apply pages are never candidates; loans rank low', () => {
  const schedule = feeScore({ url: `${SITE}/docs/fee-schedule.pdf`, text: 'Schedule of Fees' });
  const disclosures = feeScore({ url: `${SITE}/disclosures`, text: 'Disclosures' });
  assert.ok(schedule > disclosures && disclosures > 0);
  assert.equal(feeScore({ url: `${SITE}/login`, text: 'Log in to see fees' }), 0);
  assert.equal(feeScore({ url: `${SITE}/apply`, text: 'Apply now' }), 0);
  assert.equal(feeScore({ url: `${SITE}/about`, text: 'About us' }), 0);
  assert.ok(feeScore({ url: `${SITE}/mortgage-fees`, text: 'Mortgage fees' }) < feeScore({ url: `${SITE}/fees`, text: 'Fees' }));
});

test('site maps: addresses are read, and an index of site maps is told apart', () => {
  const urls = sitemapUrls('<urlset><url><loc> https://example.test/fees </loc></url><url><loc>https://example.test/a&amp;b</loc></url></urlset>');
  assert.deepEqual(urls, ['https://example.test/fees', 'https://example.test/a&b']);
  assert.equal(isSitemapIndex(['https://example.test/sm1.xml']), true);
  assert.equal(isSitemapIndex(urls), false);
});

test('format labels come from the bytes and the page shape', () => {
  assert.equal(formatOf(PDF_WITH_TEXT('x'), 'application/pdf'), 'text_pdf');
  assert.equal(formatOf(Buffer.from('%PDF-1.4\n/XObject /Image\n%%EOF'), 'application/pdf'), 'image_pdf');
  assert.equal(formatOf(Buffer.from(`<html><body><p>${'Fee text. '.repeat(80)}</p></body></html>`), 'text/html'), 'web_page');
  assert.equal(formatOf(Buffer.from('<html><body><div id="app"></div><script src="a.js"></script></body></html>'), 'text/html'), 'js_page');
  assert.equal(formatOf(Buffer.from(`<html><body><div role="tabpanel">${'Fees '.repeat(200)}</div></body></html>`), 'text/html'), 'tabbed_page');
  assert.equal(formatOf(Buffer.from('<html><body><iframe src="/f.pdf"></iframe></body></html>'), 'text/html'), 'embedded_viewer');
  assert.equal(formatOf(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]), 'image/png'), 'image');
});
