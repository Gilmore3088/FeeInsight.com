// Magellan reaches more fee schedules: a refusal is scoped to the host that refused, and a search
// with no fee schedule looks further on the same site. Fake web and fake model only: no real site
// is fetched and no money is spent.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFetcher, userAgent } from './fetcher.ts';
import { findSources, MAX_SITEMAPS, type MagellanContext } from './find.ts';
import { MAX_DEEP_PAGES, MAX_DEEP_SITEMAPS, searchDeeper, type DeepSession } from './deeper.ts';
import { extractLinks } from './links.ts';
import { onSite, registrableDomain, siteOf } from './site.ts';
import { reviewList, type MagellanState } from './store.ts';
import { fakeModel, fakeWeb, PDF_WITH_TEXT, type Page } from './fakes.test.ts';

const SITE = 'https://bank.test';
const INST = { id: 21, name: 'Test State Bank', homeUrl: `${SITE}/` };
const T0 = new Date('2026-12-01T12:00:00Z');
const SCHEDULE = PDF_WITH_TEXT('Overdraft fee $30');

function setup(pages: Record<string, Page>, replies: (string | object)[], state?: MagellanState) {
  const web = fakeWeb(pages);
  const model = fakeModel(replies);
  const ctx: MagellanContext = {
    fetcher: createFetcher({ http: web.http, userAgent: userAgent('ops@example.test'), now: web.now, sleep: web.sleep }),
    client: model.client, model: 'm', runId: 'run-1', outDir: mkdtempSync(join(tmpdir(), 'magellan-cov-')),
    state: state ?? { institutions: {}, documents: [] }, now: () => T0,
  };
  return { web, model, ctx };
}
const store = (...docs: object[]) => ({ action: 'store', docs });
const done = { action: 'done', note: 'nothing more' };
const lastMessage = (m: ReturnType<typeof fakeModel>, i: number) => m.requests[i].messages.at(-1)!.content;
const sitemap = (urls: string[]) => `<urlset>${urls.map((u) => `<url><loc>${u}</loc></url>`).join('')}</urlset>`;

// ---------- 1. a refusal is scoped to the host that refused ----------

test('should_skip_only_the_subdomain_when_it_refuses_and_keep_searching_the_institution', async () => {
  const home = '<a href="https://b-dev.bank.test/fees.pdf">Fee Schedule</a><a href="/checking">Checking accounts</a>';
  const { ctx, web } = setup({
    [`${SITE}/`]: home, 'https://b-dev.bank.test/robots.txt': { status: 403 }, 'https://b-dev.bank.test/fees.pdf': { status: 403 },
    [`${SITE}/checking`]: '<p>Monthly fee $10</p>',
  }, [store({ n: 1, contentKind: 'consumer_fee_schedule', role: 'primary' }, { n: 2, contentKind: 'product_page', role: 'supporting' }), done]);
  const r = await findSources(ctx, INST);
  assert.equal(r.status, 'assembled', 'the institution is not blocked');
  assert.ok(r.problems.some((p) => /refused: https:\/\/b-dev\.bank\.test\/fees\.pdf: .*403.*another site/.test(p)));
  assert.ok(ctx.state.refusedHosts?.['b-dev.bank.test'], 'the refusing host is kept, never asked again');
  assert.equal(web.paths().filter((p) => p === 'https://b-dev.bank.test/fees.pdf').length, 1,
    'a 403 on robots.txt is no rules (RFC 9309): the page is asked once, and its 403 refuses');
  assert.deepEqual(ctx.state.institutions['21'].homeHosts, ['bank.test']);
});

test('should_still_block_the_institution_when_the_home_page_refuses_after_a_403_robots_txt', async () => {
  const { ctx, model } = setup({ [`${SITE}/robots.txt`]: { status: 403 }, [`${SITE}/`]: { status: 403 } }, [done]);
  const r = await findSources(ctx, INST);
  assert.equal(r.status, 'blocked_for_automation');
  assert.equal(model.requests.length, 0);
});

test('should_still_block_when_the_www_home_host_refuses_mid_search', async () => {
  const inst = { ...INST, homeUrl: 'https://www.bank.test/' };
  const { ctx } = setup({ 'https://www.bank.test/': '<a href="https://bank.test/disclosures">Disclosures</a>',
    'https://bank.test/disclosures': { status: 403 } }, [{ action: 'open', n: [1] }, done]);
  const r = await findSources(ctx, inst);
  assert.equal(r.status, 'blocked_for_automation', 'bank.test and www.bank.test are one home host');
});

test('should_block_when_the_host_the_home_page_landed_on_refuses_later', async () => {
  const { ctx } = setup({ [`${SITE}/`]: { status: 301, headers: { location: 'https://newname.test/' } },
    'https://newname.test/': '<a href="/disclosures">Disclosures</a>', 'https://newname.test/disclosures': { status: 403 } },
  [{ action: 'open', n: [1] }, done]);
  const r = await findSources(ctx, INST);
  assert.equal(r.status, 'blocked_for_automation', 'an off-domain landing host is home for this run');
  assert.deepEqual(ctx.state.institutions['21'].homeHosts, ['bank.test'], 'but it is never kept');
});

test('should_keep_a_landing_host_on_the_same_domain_as_home', async () => {
  const { ctx } = setup({ [`${SITE}/`]: { status: 302, headers: { location: 'https://online.bank.test/' } },
    'https://online.bank.test/': '<p>hi</p>' }, [done]);
  await findSources(ctx, INST);
  assert.deepEqual(ctx.state.institutions['21'].homeHosts, ['bank.test', 'online.bank.test']);
});

test('should_not_let_an_off_domain_redirect_make_its_subdomains_eligible_on_a_later_run', async () => {
  // Run 1: the home page redirects to another domain.
  const one = setup({ [`${SITE}/`]: { status: 302, headers: { location: 'https://evil.test/' } }, 'https://evil.test/': '<p>hi</p>' }, [done]);
  await findSources(one.ctx, INST);
  assert.deepEqual(one.ctx.state.institutions['21'].homeHosts, ['bank.test']);
  // Run 2, from the saved state: the home page no longer redirects and links to sub.evil.test.
  const two = setup({ [`${SITE}/`]: '<a href="https://sub.evil.test/disclosures">Disclosures</a>',
    'https://sub.evil.test/disclosures': '<a href="/fee-schedule.pdf">Fee Schedule</a>' }, [done], one.ctx.state);
  const r = await findSources(two.ctx, INST);
  assert.ok(!two.web.paths().some((p) => p.startsWith('https://sub.evil.test/')), 'the deeper search does not open it');
  assert.equal(r.deeper?.pages, 0);
});

test('should_skip_a_busy_subdomain_without_stopping_the_search', async () => {
  const home = '<a href="https://docs.bank.test/fees.pdf">Fee Schedule</a><a href="/fees.pdf">Schedule of Fees 2026</a>';
  const { ctx } = setup({ [`${SITE}/`]: home, 'https://docs.bank.test/fees.pdf': { status: 503 }, [`${SITE}/fees.pdf`]: SCHEDULE },
    [store({ n: 1, contentKind: 'consumer_fee_schedule', role: 'primary' }),
      store({ n: 2, contentKind: 'consumer_fee_schedule', role: 'primary' }), done]);
  const r = await findSources(ctx, INST);
  assert.equal(r.status, 'found');
  assert.equal(ctx.state.institutions['21'].busyRuns, 0, 'a busy subdomain is not the home site being down');
});

test('should_put_the_institution_on_the_review_list_when_only_a_refusing_subdomain_held_a_source', async () => {
  const { ctx } = setup({ [`${SITE}/`]: '<a href="https://b-dev.bank.test/fees.pdf">Fee Schedule</a>',
    'https://b-dev.bank.test/robots.txt': { status: 403 }, 'https://b-dev.bank.test/fees.pdf': { status: 403 } },
  [store({ n: 1, contentKind: 'consumer_fee_schedule', role: 'primary' }), done]);
  await findSources(ctx, INST);
  assert.equal(reviewList(ctx.state)[0].reason, 'source_host_refused');
});

// ---------- 2. search harder when no fee schedule is found ----------

test('should_read_links_held_in_data_href_and_onclick', () => {
  const html = `<button data-href="/docs/fee-schedule.pdf">Schedule of Fees</button>
    <div class="x" onclick="window.open('/docs/Loan%20and%20Deposit%20Products.pdf','_blank')"><span>Loan and Deposit Products</span></div>
    <span onclick="location.href=&quot;https://bank.test/tis.pdf&quot;" title="Truth in Savings"></span>
    <button onclick="toggleMenu()">Menu</button>`;
  const links = extractLinks(html, `${SITE}/cra`);
  assert.deepEqual(links.map((l) => [l.url, l.text]), [
    [`${SITE}/docs/fee-schedule.pdf`, 'Schedule of Fees'],
    [`${SITE}/docs/Loan%20and%20Deposit%20Products.pdf`, 'Loan and Deposit Products'],
    [`${SITE}/tis.pdf`, 'Truth in Savings'],
  ]);
});

test('should_search_further_site_maps_when_nothing_was_found_and_show_the_model_what_it_found', async () => {
  const children = Array.from({ length: 6 }, (_, i) => `${SITE}/sitemap-${i + 1}.xml`);
  const pages: Record<string, Page> = {
    [`${SITE}/`]: '<a href="/about">About us</a>',
    [`${SITE}/sitemap.xml`]: sitemap(children),
    [children[3]]: sitemap([`${SITE}/wp-content/uploads/schedule-of-fees.pdf`, 'https://other.test/fee-schedule.pdf']),
    [`${SITE}/wp-content/uploads/schedule-of-fees.pdf`]: SCHEDULE,
  };
  for (const c of children.slice(0, 3)) pages[c] = sitemap([`${SITE}/about`]);
  const { ctx, model, web } = setup(pages, [done, store({ n: 1, contentKind: 'consumer_fee_schedule', role: 'primary' }), done]);
  const r = await findSources(ctx, INST);
  assert.equal(r.status, 'found');
  assert.equal(ctx.state.institutions['21'].findTier, 2);
  assert.match(lastMessage(model, 1), /No fee schedule is stored yet/);
  assert.match(lastMessage(model, 1), /schedule-of-fees\.pdf/);
  assert.doesNotMatch(lastMessage(model, 1), /other\.test/, 'same site only');
  assert.ok(!web.paths().includes('https://other.test/fee-schedule.pdf'));
  assert.ok(r.deeper && r.deeper.sitemaps > 0);
  assert.equal(model.requests.length, 3, 'the same turn budget: no extra model calls beyond it');
});

test('should_open_unopened_same_site_pages_and_pick_up_their_onclick_documents', async () => {
  const pdf = `${SITE}/docs/Loan%20and%20Deposit%20Products.pdf`;
  const { ctx, model, web } = setup({
    [`${SITE}/`]: '<a href="/cra">Community Reinvestment Act</a><a href="https://elsewhere.test/disclosures">Disclosures</a>',
    [`${SITE}/cra`]: `<p>Public file</p><div onclick="window.open('/docs/Loan%20and%20Deposit%20Products.pdf')">Loan and Deposit Products</div>`,
    [pdf]: SCHEDULE,
  }, [done, store({ n: 3, contentKind: 'consumer_fee_schedule', role: 'primary' }), done]);
  const r = await findSources(ctx, INST);
  assert.ok(web.paths().includes(`${SITE}/cra`), 'the CRA page is opened by plain code');
  assert.ok(!web.paths().includes('https://elsewhere.test/disclosures'), 'another site\'s page is not opened');
  assert.match(lastMessage(model, 1), /\[3\] Loan and Deposit Products/);
  assert.equal(r.status, 'found');
  assert.equal(r.deeper?.pages, 1);
});

test('should_not_search_further_when_both_audiences_have_a_schedule', async () => {
  const { ctx, model } = setup({ [`${SITE}/`]: '<a href="/fees.pdf">Fee Schedule</a>', [`${SITE}/fees.pdf`]: SCHEDULE },
    [store({ n: 1, contentKind: 'combined_fee_schedule', role: 'primary' }), done]);
  const r = await findSources(ctx, INST);
  assert.equal(r.deeper, undefined);
  assert.equal(model.requests.length, 2);
});

test('should_search_further_for_the_business_schedule_when_only_the_consumer_one_was_stored', async () => {
  const { ctx } = setup({ [`${SITE}/`]: '<a href="/fees.pdf">Fee Schedule</a>', [`${SITE}/fees.pdf`]: SCHEDULE },
    [store({ n: 1, contentKind: 'consumer_fee_schedule', role: 'primary' }), done, done]);
  const r = await findSources(ctx, INST);
  assert.ok(r.deeper, 'the deeper search ran');
  assert.equal(r.status, 'found');
});

test('should_not_ask_the_model_again_when_the_deeper_search_finds_nothing_new', async () => {
  const { ctx, model } = setup({ [`${SITE}/`]: '<a href="/about">About us</a>' }, [done]);
  const r = await findSources(ctx, INST);
  assert.equal(r.status, 'not_published');
  assert.equal(model.requests.length, 1);
  assert.deepEqual(r.deeper, { sitemaps: 0, pages: 0, links: 0 });
});

test('should_bound_the_deeper_search_by_its_named_limits', async () => {
  const children = Array.from({ length: 30 }, (_, i) => `${SITE}/sm-${i}.xml`);
  const pageUrls = Array.from({ length: 10 }, (_, i) => `${SITE}/disclosures-${i}`);
  const pages: Record<string, Page> = { [`${SITE}/`]: '<p>hi</p>', [`${SITE}/sitemap.xml`]: sitemap(children) };
  for (const c of children) pages[c] = sitemap(pageUrls);
  for (const p of pageUrls) pages[p] = '<p>nothing</p>';
  const { ctx, web } = setup(pages, [done]);
  const r = await findSources(ctx, INST);
  const sitemapsAsked = web.paths().filter((p) => /sitemap\.xml$|sm-\d+\.xml$/.test(p)).length;
  assert.equal(sitemapsAsked, MAX_SITEMAPS + MAX_DEEP_SITEMAPS);
  assert.equal(web.paths().filter((p) => /disclosures-\d$/.test(p)).length, MAX_DEEP_PAGES);
  assert.equal(r.deeper?.pages, MAX_DEEP_PAGES);
});

test('should_read_each_site_map_once_even_when_two_indexes_or_a_redirect_name_it', async () => {
  const index = sitemap([`${SITE}/page-sitemap.xml`, `${SITE}/page-sitemap.xml`]);
  const { ctx, web } = setup({
    [`${SITE}/robots.txt`]: `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap_index.xml\nSitemap: ${SITE}/sitemap_index.xml`,
    [`${SITE}/`]: '<p>hi</p>', [`${SITE}/sitemap_index.xml`]: index,
    [`${SITE}/sitemap.xml`]: { status: 301, headers: { location: `${SITE}/sitemap_index.xml` } },
    [`${SITE}/page-sitemap.xml`]: sitemap([`${SITE}/about`]),
  }, [done]);
  await findSources(ctx, INST);
  // The repeated name is asked once; /sitemap.xml is always asked, and its redirect lands on the
  // index a second time over HTTP, but the index is not read (or its files queued) again.
  assert.equal(web.paths().filter((p) => p === `${SITE}/sitemap_index.xml`).length, 2);
  assert.equal(web.paths().filter((p) => p === `${SITE}/sitemap.xml`).length, 1);
  assert.equal(web.paths().filter((p) => p === `${SITE}/page-sitemap.xml`).length, 1);
});

// The home site's /sitemap.xml lists the fee schedule; robots.txt names one other site map that
// answers but does not help. In every case the schedule must reach the model.
const NAMED = `${SITE}/news-sitemap.xml`;
const fallbackCases: [string, string, Page][] = [
  ['a partial (news only) site map', NAMED, sitemap([`${SITE}/news/branch-opening`])],
  ['an empty site map', NAMED, '<urlset></urlset>'],
  ['a soft-404 page answering 200', NAMED, '<html><title>Page not found</title><p>Sorry, nothing here.</p></html>'],
  ['a site map on a subdomain', 'https://cdn.bank.test/sitemap.xml', sitemap([`${SITE}/about`])],
];
for (const [what, named, body] of fallbackCases) {
  test(`should_still_read_the_home_sitemap_xml_when_robots_names_${what.replace(/\W+/g, '_')}`, async () => {
    const { ctx, model, web } = setup({
      [`${SITE}/robots.txt`]: `User-agent: *\nAllow: /\nSitemap: ${named}`, [named]: body,
      [`${SITE}/`]: '<a href="/about">About us</a>',
      [`${SITE}/sitemap.xml`]: sitemap([`${SITE}/docs/fee-schedule.pdf`]),
    }, [done]);
    await findSources(ctx, INST);
    assert.ok(web.paths().includes(named), 'the named site map is read first');
    assert.ok(web.paths().includes(`${SITE}/sitemap.xml`));
    assert.match(model.requests[0].messages[0].content, /bank\.test\/docs\/fee-schedule\.pdf/, what);
  });
}

test('should_read_the_home_sites_sitemap_xml_when_every_site_map_robots_names_fails', async () => {
  // The Texas Capital pattern: robots.txt names site maps on development hosts that refuse.
  const { ctx, model, web } = setup({
    [`${SITE}/robots.txt`]: 'User-agent: *\nAllow: /\nSitemap: https://b-dev.bank.test/sitemap.xml\nSitemap: https://b-stage.bank.test/sitemap.xml',
    'https://b-dev.bank.test/robots.txt': { status: 403 }, 'https://b-stage.bank.test/robots.txt': { status: 403 },
    [`${SITE}/`]: '<a href="/about">About us</a>',
    [`${SITE}/sitemap.xml`]: sitemap([`${SITE}/docs/fee-schedule.pdf`]),
    [`${SITE}/docs/fee-schedule.pdf`]: SCHEDULE,
  }, [store({ n: 1, contentKind: 'consumer_fee_schedule', role: 'primary' }), done]);
  const r = await findSources(ctx, INST);
  assert.ok(web.paths().includes(`${SITE}/sitemap.xml`));
  assert.match(model.requests[0].messages[0].content, /bank\.test\/docs\/fee-schedule\.pdf/);
  assert.equal(r.status, 'found');
});

test('should_treat_ips_two_part_suffixes_state_us_names_and_trailing_dots_as_sites', () => {
  assert.equal(registrableDomain('https://online.bank.com/'), 'bank.com');
  assert.equal(registrableDomain('https://www.bank.co.uk/'), 'bank.co.uk');
  assert.equal(registrableDomain('https://cu.com.br/'), 'cu.com.br');
  assert.equal(registrableDomain('https://www.citybank.austin.tx.us/'), 'austin.tx.us');
  assert.equal(registrableDomain('https://10.1.2.3/x'), '10.1.2.3');
  assert.equal(registrableDomain('https://[2001:db8::1]/x'), '[2001:db8::1]');
  assert.equal(registrableDomain('bank.com.'), 'bank.com');
  assert.equal(siteOf('https://www.bank.test./fees'), 'bank.test');
  assert.ok(onSite('https://docs.bank.test./f.pdf', 'bank.test.'));
});

test('should_count_a_trailing_dot_home_host_as_home', async () => {
  const { ctx } = setup({ 'https://bank.test./': { status: 403 } }, []);
  const r = await findSources(ctx, { ...INST, homeUrl: 'https://bank.test./' });
  assert.equal(r.status, 'blocked_for_automation');
  assert.deepEqual(ctx.state.institutions['21'].homeHosts, ['bank.test']);
});

test('should_obey_robots_disallow_during_the_deeper_search', async () => {
  const { ctx, web } = setup({
    [`${SITE}/robots.txt`]: 'User-agent: *\nDisallow: /private/',
    [`${SITE}/`]: '<a href="/private/disclosures">Disclosures</a><a href="/about">About us</a>',
    [`${SITE}/private/disclosures`]: '<a href="/fee-schedule.pdf">Fee Schedule</a>',
  }, [done]);
  const r = await findSources(ctx, INST);
  assert.ok(!web.paths().includes(`${SITE}/private/disclosures`));
  assert.ok(r.problems.some((p) => /^disallowed: .*\/private\/disclosures: robots\.txt disallows/.test(p)));
});

test('should_not_count_pages_the_fetch_budget_refused_as_opened', async () => {
  const cand = (n: number) => ({ n, url: `${SITE}/disclosures-${n}`, text: 'Disclosures', foundOn: 'home page', score: 4, path: [], depth: 1 });
  let fetchesLeft = 1;
  const asked: string[] = [];
  const s: DeepSession = {
    cands: new Map([1, 2, 3].map((n) => [n, cand(n)])), shown: new Set(), fetched: new Set(),
    isSameSite: () => true, stopped: () => false, readMoreSitemaps: async () => 0, followLinks: () => null,
    get: async (url) => {
      asked.push(url);
      if (fetchesLeft-- <= 0) return { kind: 'failed', url, reason: 'fetch budget of 25 used' };
      return { kind: 'ok', url, status: 200, contentType: 'text/html', headers: {}, body: Buffer.from('<p>x</p>') };
    },
  };
  const r = await searchDeeper(s, MAX_SITEMAPS);
  assert.equal(r.pages, 1, 'only the page actually fetched counts');
  assert.equal(asked.length, 2, 'it stops at the first budget refusal');
});

test('should_match_fee_document_words_whole_and_ignore_appointment_schedules', async () => {
  // Read only by the deeper search (the fourth site map), so the first message never shows them.
  // The noise links score as candidates ("checking", "savings"), so only the word test drops them.
  const children = Array.from({ length: 4 }, (_, i) => `${SITE}/sm-${i}.xml`);
  const pages: Record<string, Page> = { [`${SITE}/`]: '<a href="/about">About us</a>', [`${SITE}/sitemap.xml`]: sitemap(children) };
  for (const c of children.slice(0, 3)) pages[c] = sitemap([`${SITE}/about`]);
  pages[children[3]] = sitemap([`${SITE}/checking/feedback`, `${SITE}/savings/coffee-hour`, `${SITE}/checking/schedule-an-appointment`,
    `${SITE}/docs/fee_schedule.pdf`, `${SITE}/docs/service-charge-schedule.pdf`]);
  const { ctx, model } = setup(pages, [done, done]);
  await findSources(ctx, INST);
  const shown = lastMessage(model, 1);
  assert.match(shown, /fee_schedule\.pdf/);
  assert.match(shown, /service-charge-schedule\.pdf/);
  assert.doesNotMatch(shown, /feedback|coffee|appointment/);
});

test('should_space_deeper_requests_and_send_the_contact_user_agent', async () => {
  const { ctx, web } = setup({ [`${SITE}/`]: '<a href="/disclosures">Disclosures</a>', [`${SITE}/disclosures`]: '<p>x</p>' }, [done]);
  await findSources(ctx, INST);
  const toSite = web.requests.filter((q) => q.url.startsWith(SITE));
  for (let i = 1; i < toSite.length; i++) assert.ok(toSite[i].at - toSite[i - 1].at >= 2000);
  assert.ok(web.requests.every((q) => /contact ops@example\.test/.test(q.headers['user-agent'])));
});
