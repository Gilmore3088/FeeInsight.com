import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRobots } from './robots.ts';
import { createFetcher, MIN_GAP_MS, PRODUCT_TOKEN, refusalReason, userAgent } from './fetcher.ts';
import { extractLinks, feeScore, formatOf, isSitemapIndex, sitemapUrls } from './links.ts';
import { fakeWeb, PDF_WITH_TEXT } from './fakes.test.ts';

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

test('a bot check page or a refusing robots.txt is a refusal too', async () => {
  const challenge = { status: 503, headers: { 'content-type': 'text/html' }, body: Buffer.from('<p>Please complete the CAPTCHA</p>') };
  assert.match(refusalReason(challenge)!, /bot check/);
  assert.equal(refusalReason({ status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('<p>Fees</p>') }), null);
  const web = fakeWeb({ [`${SITE}/robots.txt`]: { status: 401 }, [`${SITE}/`]: 'home' });
  const r = await fetcherFor(web).get(`${SITE}/`);
  assert.equal(r.kind, 'refused');
  assert.deepEqual(web.paths(), [`${SITE}/robots.txt`]);
});

test('robots.txt that cannot be read (5xx) means nothing on the host is fetched; a 404 means no rules', async () => {
  const down = fakeWeb({ [`${SITE}/robots.txt`]: { status: 500 }, [`${SITE}/`]: 'home' });
  assert.equal((await fetcherFor(down).get(`${SITE}/`)).kind, 'failed');
  assert.deepEqual(down.paths(), [`${SITE}/robots.txt`]);
  const none = fakeWeb({ [`${SITE}/`]: 'home' });
  assert.equal((await fetcherFor(none).get(`${SITE}/`)).kind, 'ok');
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
