import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createFetcher, userAgent } from './fetcher.ts';
import { findSources, MAGELLAN_FIND_METHOD, MAX_FETCHES, MAX_TURNS, parseReply, refreshSources, type MagellanContext } from './find.ts';
import { runFileOf, runMagellan } from './run.ts';
import { loadState, reviewList, sha256, upsertDocument, visitFor, type MagellanState } from './store.ts';
import { fakeModel, fakeWeb, PDF_WITH_TEXT, type Page } from './fakes.test.ts';

const SITE = 'https://bank.test';
const INST = { id: 11, name: 'Test Savings Bank', homeUrl: `${SITE}/` };
const T0 = new Date('2026-11-30T12:00:00Z');
const HOME = `<html><title>Home</title><body>
  <a href="/personal/checking">Checking</a>
  <a href="/disclosures">Disclosures</a>
  <a href="/docs/fee-schedule.pdf">Schedule of Fees</a>
  <a href="/login">Log in</a></body></html>`;
const SCHEDULE = PDF_WITH_TEXT('Overdraft fee $30');

function setup(pages: Record<string, Page>, replies: (string | object)[], state?: MagellanState, now = T0) {
  const web = fakeWeb(pages);
  const model = fakeModel(replies);
  const outDir = mkdtempSync(join(tmpdir(), 'magellan-'));
  const ctx: MagellanContext = {
    fetcher: createFetcher({ http: web.http, userAgent: userAgent('ops@example.test'), now: web.now, sleep: web.sleep }),
    client: model.client, model: 'm', runId: 'run-1', outDir, state: state ?? { institutions: {}, documents: [] }, now: () => now,
  };
  return { web, model, ctx, outDir };
}

const store = (...docs: object[]) => ({ action: 'store', docs });

test('a reply is read as one JSON object', () => {
  assert.deepEqual(parseReply('ok {"action":"open","n":[1,"x",2]}'), { action: 'open', n: [1, 2] });
  assert.deepEqual(parseReply('{"action":"done"}'), { action: 'done', note: '' });
  assert.equal(parseReply('nothing'), null);
});

test('tier 1: a home page link to the fee schedule is stored with date, hash, address, type and labels', async () => {
  // Home page links are numbered in page order: [1] Checking, [2] Disclosures, [3] Schedule of Fees.
  const { ctx, model, outDir, web } = setup({ [`${SITE}/`]: HOME, [`${SITE}/docs/fee-schedule.pdf`]: SCHEDULE }, [
    store({ n: 3, contentKind: 'consumer_fee_schedule', role: 'primary', printedDate: 'Effective 1/1/2026' }),
    { action: 'done', note: 'found' },
  ]);
  const r = await findSources(ctx, INST);
  assert.equal(r.status, 'found');
  assert.equal(r.turns, 2);
  const inst = ctx.state.institutions['11'];
  assert.equal(inst.findTier, 1);
  assert.equal(inst.sourceStatus, 'found');
  const [doc] = ctx.state.documents;
  assert.equal(doc.url, `${SITE}/docs/fee-schedule.pdf`);
  assert.equal(doc.fetchedAt, T0.toISOString());
  assert.equal(doc.contentSha256, sha256(SCHEDULE));
  assert.equal(doc.mimeType, 'application/pdf');
  assert.equal(doc.format, 'text_pdf');
  assert.equal(doc.contentKind, 'consumer_fee_schedule');
  assert.equal(doc.role, 'primary');
  assert.equal(doc.linkStatus, 'linked');
  assert.equal(doc.printedDate, 'Effective 1/1/2026');
  assert.equal(doc.clickPath, 'home page > Schedule of Fees');
  assert.deepEqual(readFileSync(join(outDir, doc.storagePath)), SCHEDULE);
  assert.ok(!web.paths().includes(`${SITE}/login`), 'a sign-in page is never fetched');
  const first = model.requests[0].messages[0].content;
  assert.doesNotMatch(first, /bank\.test\/login/, 'sign-in links are not shown to the model');
});

test('tier 2: Magellan opens a disclosures page and stores the schedule linked there; FAQ is a partial source', async () => {
  const home = `<a href="/disclosures">Disclosures</a><a href="/help/faq">FAQ</a>`;
  const disclosures = `<p>Our disclosures</p><a href="/files/tis.pdf">Truth in Savings Disclosure</a><a href="/files/fees-2026.pdf">Fee Schedule 2026</a>`;
  const { ctx } = setup({ [`${SITE}/`]: home, [`${SITE}/disclosures`]: disclosures, [`${SITE}/files/fees-2026.pdf`]: SCHEDULE,
    [`${SITE}/help/faq`]: '<p>Is there a fee? Yes, $5.</p>' }, [
    { action: 'open', n: [1] },
    store({ n: 4, contentKind: 'consumer_fee_schedule', role: 'primary' }, { n: 2, contentKind: 'faq_page', role: 'supporting' }),
    { action: 'done', note: 'stored' },
  ]);
  const r = await findSources(ctx, INST);
  assert.equal(r.status, 'found');
  assert.equal(ctx.state.institutions['11'].findTier, 2);
  const byKind = Object.fromEntries(ctx.state.documents.map((d) => [d.contentKind, d]));
  assert.equal(byKind.consumer_fee_schedule.clickPath, 'home page > Disclosures > Fee Schedule 2026');
  assert.equal(byKind.faq_page.role, 'supporting');
});

test('only partial sources: the institution is assembled, tier 4', async () => {
  const { ctx } = setup({ [`${SITE}/`]: '<a href="/checking">Checking accounts</a>', [`${SITE}/checking`]: '<p>Monthly fee $10</p>' }, [
    store({ n: 1, contentKind: 'product_page', role: 'primary' }), { action: 'done', note: 'only a product page' },
  ]);
  await findSources(ctx, INST);
  const inst = ctx.state.institutions['11'];
  assert.equal(inst.sourceStatus, 'assembled');
  assert.equal(inst.findTier, 4);
  assert.equal(ctx.state.documents[0].role, 'supporting', 'a product page cannot be primary');
  assert.match(ctx.state.documents[0].notes!, /cannot be a primary source/);
});

test('nothing published: tier 5, on the review list with what was checked', async () => {
  const { ctx } = setup({ [`${SITE}/`]: '<a href="/about">About</a>' }, [{ action: 'done', note: 'no fee pages' }]);
  await findSources(ctx, INST);
  const [row] = reviewList(ctx.state);
  assert.equal(row.reason, 'not_published');
  assert.equal(row.findTier, 5);
  assert.match(row.sourceNotes!, /checked 2026-11-30.*0 candidate links/);
});

test('a refusal stops the institution at once: blocked for automation, on the review list, no more requests', async () => {
  const { ctx, web } = setup({ [`${SITE}/`]: HOME, [`${SITE}/docs/fee-schedule.pdf`]: { status: 403 } }, [
    store({ n: 3, contentKind: 'consumer_fee_schedule', role: 'primary' }, { n: 2, contentKind: 'other', role: 'supporting' }),
  ]);
  const r = await findSources(ctx, INST);
  assert.equal(r.status, 'blocked_for_automation');
  assert.equal(r.turns, 1);
  const after = web.paths().indexOf(`${SITE}/docs/fee-schedule.pdf`);
  assert.equal(web.paths().length, after + 1, 'nothing is requested after the refusal');
  assert.equal(reviewList(ctx.state)[0].reason, 'blocked_for_automation');
  assert.match(reviewList(ctx.state)[0].sourceNotes!, /refused automated visitors.*403/);
});

test('robots.txt that forbids the home page: blocked, and no model call is made', async () => {
  const { ctx, model } = setup({ [`${SITE}/robots.txt`]: 'User-agent: *\nDisallow: /', [`${SITE}/`]: HOME }, [{ action: 'done' }]);
  const r = await findSources(ctx, INST);
  assert.equal(r.status, 'blocked_for_automation');
  assert.equal(model.requests.length, 0);
});

test('site map addresses with fee words become candidates', async () => {
  const { ctx, model } = setup({
    [`${SITE}/robots.txt`]: `Sitemap: ${SITE}/sm-index.xml`,
    [`${SITE}/sm-index.xml`]: `<sitemapindex><sitemap><loc>${SITE}/sm-pages.xml</loc></sitemap></sitemapindex>`,
    [`${SITE}/sm-pages.xml`]: `<urlset><url><loc>${SITE}/about</loc></url><url><loc>${SITE}/forms/fee-schedule.pdf</loc></url></urlset>`,
    [`${SITE}/`]: '<p>Welcome</p>', [`${SITE}/forms/fee-schedule.pdf`]: SCHEDULE,
  }, [store({ n: 1, contentKind: 'consumer_fee_schedule', role: 'primary' }), { action: 'done', note: 'ok' }]);
  await findSources(ctx, INST);
  assert.match(model.requests[0].messages[0].content, /\[1\] \(no text\) \| https:\/\/bank\.test\/forms\/fee-schedule\.pdf \| found on site map/);
  assert.doesNotMatch(model.requests[0].messages[0].content, /\/about/);
  assert.equal(ctx.state.documents[0].linkStatus, 'unknown');
  assert.equal(ctx.state.institutions['11'].findTier, 2);
});

test('the turn budget ends the search, and every call goes through the capped wrapper', async () => {
  const { ctx, model } = setup({ [`${SITE}/`]: HOME }, ['not json']);
  const r = await findSources(ctx, INST);
  assert.equal(r.turns, MAX_TURNS);
  assert.match(r.note, /turn budget/);
  assert.equal(model.ledger.entries.length, MAX_TURNS);
  assert.ok(model.ledger.entries.every((e) => e.agent === 'magellan' && e.outcome === 'ok'));
  assert.match(model.requests[1].messages.at(-1)!.content, /not one JSON object/);
});

test('one primary per institution: a second schedule labelled primary is kept as supporting, with a note', async () => {
  const home = '<a href="/a/fee-schedule.pdf">Fee Schedule</a><a href="/b/fees.pdf">Fees</a>';
  const { ctx } = setup({ [`${SITE}/`]: home, [`${SITE}/a/fee-schedule.pdf`]: SCHEDULE, [`${SITE}/b/fees.pdf`]: PDF_WITH_TEXT('other') }, [
    store({ n: 1, contentKind: 'consumer_fee_schedule', role: 'primary' }, { n: 2, contentKind: 'consumer_fee_schedule', role: 'primary' }),
    { action: 'done', note: '' },
  ]);
  await findSources(ctx, INST);
  assert.deepEqual(ctx.state.documents.map((d) => d.role), ['primary', 'supporting']);
  assert.match(ctx.state.documents[1].notes!, /already stored/);
});

test('one primary per audience: the consumer and the business schedule are both primary', async () => {
  const home = '<a href="/a/consumer-fees.pdf">Consumer Fees</a><a href="/b/business-fees.pdf">Business Fees</a>';
  const { ctx } = setup({ [`${SITE}/`]: home, [`${SITE}/a/consumer-fees.pdf`]: SCHEDULE, [`${SITE}/b/business-fees.pdf`]: PDF_WITH_TEXT('business') }, [
    store({ n: 1, contentKind: 'consumer_fee_schedule', role: 'primary' }, { n: 2, contentKind: 'business_fee_schedule', role: 'primary' }),
    { action: 'done', note: '' },
  ]);
  const r = await findSources(ctx, INST);
  assert.deepEqual(ctx.state.documents.map((d) => [d.contentKind, d.role]),
    [['consumer_fee_schedule', 'primary'], ['business_fee_schedule', 'primary']]);
  assert.equal(r.status, 'found');
});

test('a combined schedule is the primary for both audiences: a business schedule after it is supporting', async () => {
  const home = '<a href="/a/fee-schedule.pdf">Fee Schedule</a><a href="/b/business-fees.pdf">Business Fees</a>';
  const { ctx } = setup({ [`${SITE}/`]: home, [`${SITE}/a/fee-schedule.pdf`]: SCHEDULE, [`${SITE}/b/business-fees.pdf`]: PDF_WITH_TEXT('business') }, [
    store({ n: 1, contentKind: 'combined_fee_schedule', role: 'primary' }, { n: 2, contentKind: 'business_fee_schedule', role: 'primary' }),
    { action: 'done', note: '' },
  ]);
  await findSources(ctx, INST);
  assert.deepEqual(ctx.state.documents.map((d) => d.role), ['primary', 'supporting']);
  assert.match(ctx.state.documents[1].notes!, /a business schedule was already stored/);
});

test('a new business schedule demotes only the old business primary, not the consumer one', () => {
  const state = storedState(new Date(T0.getTime() - 10 * DAY), SCHEDULE);
  const row = (kind: 'business_fee_schedule', sha: string) => ({ ...state.documents[0], contentKind: kind, contentSha256: sha, url: `${SITE}/${sha}.pdf` });
  upsertDocument(state, row('business_fee_schedule', 'b1'));
  upsertDocument(state, { ...row('business_fee_schedule', 'b2'), storedInRun: 'later run' });
  assert.deepEqual(state.documents.map((d) => [d.contentKind, d.role]),
    [['consumer_fee_schedule', 'primary'], ['business_fee_schedule', 'superseded'], ['business_fee_schedule', 'primary']]);
});

test('a combined schedule stored after a consumer one in the same run: both stay primary, both current', async () => {
  const home = '<a href="/a/consumer-fees.pdf">Consumer Fees</a><a href="/b/fee-schedule.pdf">All Fees</a>';
  const { ctx } = setup({ [`${SITE}/`]: home, [`${SITE}/a/consumer-fees.pdf`]: SCHEDULE, [`${SITE}/b/fee-schedule.pdf`]: PDF_WITH_TEXT('all') }, [
    store({ n: 1, contentKind: 'consumer_fee_schedule', role: 'primary' }, { n: 2, contentKind: 'combined_fee_schedule', role: 'primary' }),
    { action: 'done', note: '' },
  ]);
  await findSources(ctx, INST);
  assert.deepEqual(ctx.state.documents.map((d) => [d.contentKind, d.role]),
    [['consumer_fee_schedule', 'primary'], ['combined_fee_schedule', 'primary']]);
});

test('a new consumer schedule does not demote a combined one, which still covers business', () => {
  const state = storedState(new Date(T0.getTime() - 10 * DAY), SCHEDULE);
  state.documents[0].contentKind = 'combined_fee_schedule';
  upsertDocument(state, { ...state.documents[0], contentKind: 'consumer_fee_schedule', contentSha256: 'c2', url: `${SITE}/c2.pdf` });
  assert.deepEqual(state.documents.map((d) => d.role), ['primary', 'primary']);
});

test('rows stored in the same run never supersede each other, whatever their labels', () => {
  const state = storedState(new Date(T0.getTime() - 10 * DAY), SCHEDULE);
  // A refresh run re-fetches a changed consumer schedule, then a changed combined one: both are current.
  upsertDocument(state, { ...state.documents[0], contentSha256: 'c2', labelledBy: 'carried from A', storedInRun: 'R' });
  upsertDocument(state, { ...state.documents[0], contentKind: 'combined_fee_schedule', role: 'primary', contentSha256: 'm2', labelledBy: 'carried from B', storedInRun: 'R' });
  assert.deepEqual(state.documents.map((d) => d.role), ['superseded', 'primary', 'primary']);
});

test('a refresh never supersedes another current schedule, only the version it replaces', () => {
  const state = storedState(new Date(T0.getTime() - 100 * DAY), SCHEDULE);
  state.documents.push({ ...state.documents[0], contentKind: 'combined_fee_schedule', contentSha256: 'm1', url: `${SITE}/all.pdf` });
  // The combined schedule is re-fetched (same or new bytes) first: the consumer one stays primary.
  upsertDocument(state, { ...state.documents[1], fetchedAt: T0.toISOString() }, { demote: false });
  upsertDocument(state, { ...state.documents[1], contentSha256: 'm2', role: 'primary' }, { demote: false });
  assert.equal(state.documents[0].role, 'primary');
});

test('a search again relabels a file it stores again', () => {
  const state = storedState(new Date(T0.getTime() - 10 * DAY), SCHEDULE);
  upsertDocument(state, { ...state.documents[0], contentKind: 'business_fee_schedule', labelledBy: 'magellan new' });
  assert.deepEqual([state.documents.length, state.documents[0].contentKind, state.documents[0].labelledBy],
    [1, 'business_fee_schedule', 'magellan new']);
});

// ---------- freshness and the run ----------

const DAY = 86_400_000;
function storedState(fetchedAt: Date, body: Buffer): MagellanState {
  return {
    institutions: { '11': { id: 11, name: INST.name, websiteUrl: INST.homeUrl, findTier: 1, sourceStatus: 'found', sourceCheckedAt: fetchedAt.toISOString(), sourceNotes: null, findMethod: MAGELLAN_FIND_METHOD } },
    documents: [{ institutionId: 11, url: `${SITE}/docs/fee-schedule.pdf`, fetchedAt: fetchedAt.toISOString(), contentSha256: sha256(body),
      mimeType: 'application/pdf', storagePath: 'files/x.pdf', format: 'text_pdf', contentKind: 'consumer_fee_schedule', role: 'primary',
      linkStatus: 'linked', fetchedVia: 'plain', printedDate: null, clickPath: 'home page > Schedule of Fees', labelledBy: 'magellan old', notes: null }],
  };
}

test('what a run does: fresh is left, over 90 days is re-fetched, blocked is never retried', () => {
  const fresh = storedState(new Date(T0.getTime() - 10 * DAY), SCHEDULE);
  assert.equal(visitFor(fresh, 11, T0, MAGELLAN_FIND_METHOD), 'fresh');
  assert.equal(visitFor(storedState(new Date(T0.getTime() - 91 * DAY), SCHEDULE), 11, T0, MAGELLAN_FIND_METHOD), 'refresh');
  assert.equal(visitFor(fresh, 99, T0, MAGELLAN_FIND_METHOD), 'find');
  fresh.institutions['11'].sourceStatus = 'blocked_for_automation';
  assert.equal(visitFor(fresh, 11, T0, MAGELLAN_FIND_METHOD), 'blocked');
  fresh.institutions['11'].sourceStatus = 'not_published';
  assert.equal(visitFor(fresh, 11, T0, MAGELLAN_FIND_METHOD), 'fresh');
  fresh.institutions['11'].sourceCheckedAt = new Date(T0.getTime() - 100 * DAY).toISOString();
  assert.equal(visitFor(fresh, 11, T0, MAGELLAN_FIND_METHOD), 'find');
});

test('a changed find method searches every institution again, a found schedule included', () => {
  const state = storedState(new Date(T0.getTime() - 10 * DAY), SCHEDULE);
  const inst = state.institutions['11'];
  const older = 'magellan-prompt-1 magellan-find-1';
  inst.findMethod = older;
  // The new method may label sources differently (both schedules), so a found schedule is searched again.
  assert.equal(visitFor(state, 11, T0, MAGELLAN_FIND_METHOD), 'refind');
  for (const status of ['blocked_for_automation', 'not_published', 'assembled'] as const) {
    inst.sourceStatus = status;
    assert.equal(visitFor(state, 11, T0, MAGELLAN_FIND_METHOD), 'refind', status);
    assert.equal(visitFor(state, 11, T0, older), status === 'blocked_for_automation' ? 'blocked' : 'fresh', `${status}, same method`);
  }
  delete inst.findMethod; // saved before methods were stamped
  assert.equal(visitFor(state, 11, T0, MAGELLAN_FIND_METHOD), 'refind');
});

test('a search stamps the method that made it, so the next run with the same method leaves it alone', async () => {
  const { ctx } = setup({ [`${SITE}/`]: HOME }, [{ action: 'done', note: 'nothing' }]);
  const r = await findSources(ctx, INST);
  assert.equal(r.status, 'not_published');
  assert.equal(ctx.state.institutions['11'].findMethod, MAGELLAN_FIND_METHOD);
  assert.equal(visitFor(ctx.state, 11, T0, MAGELLAN_FIND_METHOD), 'fresh');
});

test('a run searches a blocked institution again when the method changed, with the reason in its report', async () => {
  const state = storedState(new Date(T0.getTime() - 10 * DAY), SCHEDULE);
  state.institutions['11'].sourceStatus = 'blocked_for_automation';
  state.institutions['11'].findMethod = 'magellan-prompt-1 magellan-find-1';
  const { ctx, model } = setup({ [`${SITE}/`]: HOME, [`${SITE}/docs/fee-schedule.pdf`]: SCHEDULE }, [
    store({ n: 3, contentKind: 'consumer_fee_schedule', role: 'primary' }), { action: 'done', note: 'found' },
  ], state);
  const report = await runMagellan(ctx, [INST]);
  const r = report.institutions[0] as { visit: string; visitReason?: string; status: string };
  assert.equal(r.visit, 'refind');
  assert.match(r.visitReason!, /^the find method changed \(magellan-prompt-1 magellan-find-1 -> /);
  assert.equal(r.status, 'found');
  assert.equal(model.requests.length, 2);
  assert.equal(ctx.state.documents.length, 1, 'the unchanged schedule is the same row, not a copy');
  assert.equal(ctx.state.documents[0].role, 'primary');
});

test('a search again that keeps less than before leaves the earlier sources current and the status assembled', async () => {
  const state = storedState(new Date(T0.getTime() - 10 * DAY), SCHEDULE);
  delete state.institutions['11'].findMethod; // last searched before methods were stamped
  state.institutions['11'].sourceStatus = 'assembled';
  state.institutions['11'].findTier = 4;
  state.documents[0].role = 'supporting';
  const { ctx } = setup({ [`${SITE}/`]: HOME }, [{ action: 'done', note: 'nothing new' }], state);
  const report = await runMagellan(ctx, [INST]);
  const r = report.institutions[0] as { visit: string; status: string };
  assert.equal(r.visit, 'refind');
  assert.equal(r.status, 'assembled');
  const inst = ctx.state.institutions['11'];
  assert.equal(inst.sourceStatus, 'assembled');
  assert.equal(inst.findTier, 4);
  assert.match(inst.sourceNotes!, /earlier sources stay current/);
  assert.deepEqual(reviewList(ctx.state), []);
  assert.equal(visitFor(ctx.state, 11, T0, MAGELLAN_FIND_METHOD), 'fresh');
  assert.equal(visitFor(ctx.state, 11, new Date(T0.getTime() + 81 * DAY), MAGELLAN_FIND_METHOD), 'refresh');
});

test('a search again cut short by a busy home page keeps the old method stamp, so the next run tries again', async () => {
  const state = storedState(new Date(T0.getTime() - 10 * DAY), SCHEDULE);
  delete state.institutions['11'].findMethod; // last searched before methods were stamped
  state.institutions['11'].sourceStatus = 'assembled';
  state.documents[0].role = 'supporting';
  const { ctx } = setup({ [`${SITE}/`]: { status: 503 } }, [], state);
  await runMagellan(ctx, [INST]);
  const inst = ctx.state.institutions['11'];
  assert.equal(inst.sourceStatus, 'assembled', 'the earlier sources are still current');
  assert.equal(inst.findMethod, undefined);
  assert.equal(visitFor(ctx.state, 11, T0, MAGELLAN_FIND_METHOD), 'refind');
});

test('an institution its own home host refused is not asked again by a new method: blocked, no fetch, no model call', async () => {
  const state = storedState(new Date(T0.getTime() - 10 * DAY), SCHEDULE);
  delete state.institutions['11'].findMethod; // last searched before methods were stamped
  state.documents = [];
  state.institutions['11'].sourceStatus = 'blocked_for_automation';
  state.refusedHosts = { 'bank.test': { reason: 'the site answered 403', at: T0.toISOString(), institutionId: 11 } };
  const { ctx, model, web } = setup({ [`${SITE}/`]: HOME }, [], state);
  const report = await runMagellan(ctx, [INST]);
  const r = report.institutions[0] as { visit: string; status: string; fetches: number };
  assert.equal(r.visit, 'refind');
  assert.equal(r.status, 'blocked_for_automation');
  assert.equal(r.fetches, 0);
  assert.equal(model.requests.length, 0);
  assert.equal(web.requests.length, 0);
  assert.equal(visitFor(ctx.state, 11, T0, MAGELLAN_FIND_METHOD), 'blocked');
});

test('blocked by another host, earlier primary on that host: a search again keeps it blocked and on the review list', async () => {
  const state = storedState(new Date(T0.getTime() - 10 * DAY), SCHEDULE);
  delete state.institutions['11'].findMethod; // last searched before methods were stamped
  state.institutions['11'].sourceStatus = 'blocked_for_automation';
  state.documents[0].url = 'https://docs.other.test/fee-schedule.pdf';
  state.refusedHosts = { 'docs.other.test': { reason: 'the site answered 403', at: T0.toISOString(), institutionId: 11 } };
  const { ctx } = setup({ [`${SITE}/`]: HOME }, [{ action: 'done', note: 'nothing' }], state);
  const report = await runMagellan(ctx, [INST]);
  const r = report.institutions[0] as { visit: string; status: string };
  assert.equal(r.visit, 'refind');
  assert.notEqual(r.status, 'found');
  assert.notEqual(r.status, 'assembled');
  const inst = ctx.state.institutions['11'];
  assert.doesNotMatch(inst.sourceNotes!, /earlier sources/);
  assert.deepEqual(inst.refusedElsewhere, ['docs.other.test']);
  assert.ok(ctx.state.documents[0].refusedAt, 'the refused row is marked');
  assert.deepEqual(reviewList(ctx.state).map((x) => x.reason), ['source_host_refused']);
});

test('a refresh that supersedes the primary and keeps a supporting source is assembled at tier 4, with honest notes', async () => {
  const state = storedState(new Date(T0.getTime() - 10 * DAY), SCHEDULE);
  delete state.institutions['11'].findMethod; // last searched before methods were stamped
  state.institutions['11'].sourceStatus = 'assembled';
  state.institutions['11'].findTier = 1;
  state.documents.push({ ...state.documents[0], url: `${SITE}/faq`, contentSha256: 'other', role: 'supporting', contentKind: 'fee_faq' });
  state.documents[0].role = 'superseded';
  const { ctx } = setup({ [`${SITE}/`]: HOME }, [{ action: 'done', note: 'nothing' }], state);
  await runMagellan(ctx, [INST]);
  const inst = ctx.state.institutions['11'];
  assert.equal(inst.sourceStatus, 'assembled');
  assert.equal(inst.findTier, 4);
  assert.match(inst.sourceNotes!, /^this search stored nothing new \(no new fee source found\); the 1 earlier sources stay current/);
  assert.doesNotMatch(inst.sourceNotes!, /checked again after 90 days/);
});

test('refresh, same bytes: the fetch date moves on, no new row, no model call', async () => {
  const { ctx, model } = setup({ [`${SITE}/docs/fee-schedule.pdf`]: SCHEDULE }, [], storedState(new Date(T0.getTime() - 100 * DAY), SCHEDULE));
  await refreshSources(ctx, INST);
  assert.equal(ctx.state.documents.length, 1);
  assert.equal(ctx.state.documents[0].fetchedAt, T0.toISOString());
  assert.equal(model.requests.length, 0);
});

test('refresh, new bytes: a new primary row with the labels carried, the old one superseded', async () => {
  const NEW = PDF_WITH_TEXT('Overdraft fee $35');
  const { ctx, outDir } = setup({ [`${SITE}/docs/fee-schedule.pdf`]: NEW }, [], storedState(new Date(T0.getTime() - 100 * DAY), SCHEDULE));
  await refreshSources(ctx, INST);
  const [old, now] = ctx.state.documents;
  assert.equal(old.role, 'superseded');
  assert.equal(now.role, 'primary');
  assert.equal(now.contentSha256, sha256(NEW));
  assert.equal(now.contentKind, 'consumer_fee_schedule');
  assert.match(now.labelledBy, /labels carried/);
  assert.ok(existsSync(join(outDir, now.storagePath)));
});

test('refresh, source gone: the old row is superseded and the institution is searched again', async () => {
  const { ctx } = setup({ [`${SITE}/`]: '<p>new site</p>' }, [{ action: 'done', note: 'nothing now' }], storedState(new Date(T0.getTime() - 100 * DAY), SCHEDULE));
  const r = await refreshSources(ctx, INST);
  assert.equal(r.visit, 'refresh_then_find');
  assert.match(r.visitReason!, /: /);
  assert.equal(ctx.state.documents[0].role, 'superseded');
  assert.equal(ctx.state.institutions['11'].sourceStatus, 'not_published');
});

test('a run skips blocked institutions without a request, saves state, and lists every institution', async () => {
  const state = storedState(new Date(T0.getTime() - 10 * DAY), SCHEDULE);
  state.institutions['11'].sourceStatus = 'blocked_for_automation';
  const { ctx, web, outDir } = setup({ 'https://cu.test/': '<p>hi</p>' }, [{ action: 'done', note: 'none' }], state);
  const r = await runMagellan(ctx, [INST, { id: 12, name: 'Test Credit Union', homeUrl: 'https://cu.test/' }]);
  assert.ok(!web.paths().some((p) => p.startsWith(SITE)));
  assert.equal(r.institutions.length, 2);
  assert.match((r.institutions[0] as { note: string }).note, /review list/);
  assert.equal(loadState(outDir).institutions['12'].sourceStatus, 'not_published');
});

test('the spend cap stops the run; institutions not reached are listed, not dropped', async () => {
  const { ctx } = setup({ [`${SITE}/`]: HOME, 'https://cu.test/': HOME }, [{ action: 'done' }]);
  ctx.client = fakeModel([{ action: 'done' }], 0.001).client;
  const r = await runMagellan(ctx, [INST, { id: 12, name: 'Test Credit Union', homeUrl: 'https://cu.test/' }]);
  assert.match(r.stoppedBy!, /cap/);
  assert.match((r.institutions[0] as { note: string }).note, /not finished: SpendCapError/);
  assert.match((r.institutions[1] as { note: string }).note, /not reached/);
  assert.equal(ctx.state.institutions['11'], undefined, 'an unfinished institution keeps no status, so the next run finds it');
});

// ---------- refusals, outages and budgets (review of #3046) ----------

test('a model-chosen address robots.txt forbids, with nothing else stored: blocked, on the review list', async () => {
  const { ctx } = setup({ [`${SITE}/robots.txt`]: 'User-agent: *\nDisallow: /docs/', [`${SITE}/`]: HOME },
    [store({ n: 3, contentKind: 'consumer_fee_schedule', role: 'primary' }), { action: 'done', note: 'blocked' }]);
  const r = await findSources(ctx, INST);
  assert.equal(r.status, 'blocked_for_automation');
  assert.match(ctx.state.institutions['11'].sourceNotes!, /robots\.txt disallows 1/);
});

test('another site refusing mid-redirect skips that source only; the institution is not blocked', async () => {
  const home = '<a href="/fee-schedule">Fee Schedule</a><a href="/checking">Checking accounts</a>';
  const { ctx } = setup({
    [`${SITE}/`]: home, [`${SITE}/fee-schedule`]: { status: 302, headers: { location: 'https://docs-host.test/f.pdf' } },
    'https://docs-host.test/f.pdf': { status: 403 }, [`${SITE}/checking`]: '<p>Monthly fee $10</p>',
  }, [store({ n: 1, contentKind: 'consumer_fee_schedule', role: 'primary' }, { n: 2, contentKind: 'product_page', role: 'supporting' }),
    { action: 'done', note: 'partial' }]);
  const r = await findSources(ctx, INST);
  assert.equal(r.status, 'assembled');
  assert.ok(r.problems.some((p) => /refused: .*docs-host\.test.*another site/.test(p)));
});

test('the own site refusing names the host in the notes', async () => {
  const { ctx } = setup({ [`${SITE}/`]: { status: 403 } }, []);
  await findSources(ctx, INST);
  assert.match(ctx.state.institutions['11'].sourceNotes!, /host bank\.test: the site answered 403/);
});

test('a host refused for one institution is not asked again for another in the same run', async () => {
  const { ctx, web } = setup({ [`${SITE}/`]: { status: 403 } }, [{ action: 'done' }]);
  await runMagellan(ctx, [INST, { id: 12, name: 'Same Host Branch', homeUrl: `${SITE}/branch` }]);
  assert.equal(web.paths().filter((p) => p.startsWith(`${SITE}/branch`)).length, 0);
  assert.equal(ctx.state.institutions['12'].sourceStatus, 'blocked_for_automation');
});

test('the own site going down mid-search: not_searched, tried next run, and the search stops', async () => {
  const { ctx, model } = setup({ [`${SITE}/`]: HOME, [`${SITE}/disclosures`]: { status: 503 } },
    [{ action: 'open', n: [2] }, { action: 'done', note: 'x' }]);
  const r = await findSources(ctx, INST);
  assert.equal(r.status, 'not_searched');
  assert.equal(model.requests.length, 1);
  assert.equal(visitFor(ctx.state, 11, T0, MAGELLAN_FIND_METHOD), 'find');
});

test('refresh: a refusal by the own site blocks the institution', async () => {
  const { ctx } = setup({ [`${SITE}/docs/fee-schedule.pdf`]: { status: 403 } }, [], storedState(new Date(T0.getTime() - 100 * DAY), SCHEDULE));
  const r = await refreshSources(ctx, INST);
  assert.equal(r.status, 'blocked_for_automation');
  assert.equal(ctx.state.documents[0].role, 'primary', 'the stored row is kept as it was');
});

test('refresh: a busy site leaves the rows unchanged and starts no find', async () => {
  const before = storedState(new Date(T0.getTime() - 100 * DAY), SCHEDULE);
  const { ctx, model } = setup({ [`${SITE}/docs/fee-schedule.pdf`]: { status: 500 } }, [{ action: 'done' }], before);
  const r = await refreshSources(ctx, INST);
  assert.equal(r.visit, 'refresh');
  assert.equal(ctx.state.documents.length, 1);
  assert.equal(ctx.state.documents[0].role, 'primary');
  assert.equal(ctx.state.documents[0].fetchedAt, new Date(T0.getTime() - 100 * DAY).toISOString());
  assert.equal(model.requests.length, 0);
  assert.equal(visitFor(ctx.state, 11, T0, MAGELLAN_FIND_METHOD), 'refresh', 'still stale, so tried next run');
});

test('refresh: running out of fetch budget supersedes nothing and starts no find', async () => {
  const state = storedState(new Date(T0.getTime() - 100 * DAY), SCHEDULE);
  const pages: Record<string, Page> = { [`${SITE}/docs/fee-schedule.pdf`]: SCHEDULE };
  for (let i = 0; i < MAX_FETCHES + 2; i++) {
    const url = `${SITE}/p${i}`;
    pages[url] = `<p>page ${i}</p>`;
    state.documents.push({ ...state.documents[0], url, role: 'supporting', contentKind: 'product_page', contentSha256: sha256(Buffer.from(pages[url] as string)) });
  }
  const { ctx, model } = setup(pages, [{ action: 'done' }], state);
  const r = await refreshSources(ctx, INST);
  assert.equal(r.visit, 'refresh');
  assert.equal(model.requests.length, 0);
  assert.ok(r.problems.some((p) => /fetch budget/.test(p)));
  assert.ok(ctx.state.documents.every((d) => d.role !== 'superseded'));
  assert.ok(ctx.state.documents.some((d) => d.fetchedAt !== T0.toISOString()), 'the sources past the budget keep their old date');
});

test('a superseded file found again takes the role it is given now', () => {
  const state = storedState(T0, SCHEDULE);
  state.documents[0].role = 'superseded';
  upsertDocument(state, { ...state.documents[0], role: 'supporting', fetchedAt: T0.toISOString() });
  assert.equal(state.documents.length, 1);
  assert.equal(state.documents[0].role, 'supporting');
});

test('a page that says noindex is not stored, and the same file is not stored twice', async () => {
  const home = '<a href="/fees">Fees</a><a href="/fee-schedule.pdf">Fee Schedule</a><a href="/fees.pdf">Fees PDF</a>';
  const { ctx } = setup({ [`${SITE}/`]: home, [`${SITE}/fees`]: '<meta name="robots" content="noindex"><p>Fees $5</p>',
    [`${SITE}/fee-schedule.pdf`]: SCHEDULE, [`${SITE}/fees.pdf`]: SCHEDULE }, [
    store({ n: 1, contentKind: 'faq_page', role: 'supporting' }, { n: 2, contentKind: 'consumer_fee_schedule', role: 'primary' },
      { n: 3, contentKind: 'consumer_fee_schedule', role: 'supporting' }), { action: 'done', note: '' }]);
  const r = await findSources(ctx, INST);
  assert.equal(ctx.state.documents.length, 1);
  assert.equal(ctx.state.documents[0].role, 'primary');
  assert.ok(r.problems.some((p) => /noindex/.test(p)));
});

test('a zipped site map is opened', async () => {
  const xml = `<urlset><url><loc>${SITE}/forms/fee-schedule.pdf</loc></url></urlset>`;
  const { ctx, model } = setup({ [`${SITE}/robots.txt`]: `Sitemap: ${SITE}/sm.xml.gz`, [`${SITE}/sm.xml.gz`]: { body: gzipSync(xml), type: 'application/gzip' },
    [`${SITE}/`]: '<p>hi</p>' }, [{ action: 'done', note: '' }]);
  await findSources(ctx, INST);
  assert.match(model.requests[0].messages[0].content, /forms\/fee-schedule\.pdf \| found on site map/);
});

test('the run file and review list are written after each institution, with the state', async () => {
  const { ctx, outDir } = setup({ [`${SITE}/`]: { status: 403 } }, []);
  await runMagellan(ctx, [INST]);
  const run = JSON.parse(readFileSync(runFileOf(outDir, ctx.runId), 'utf8'));
  assert.equal(run.institutions[0].status, 'blocked_for_automation');
  assert.ok(run.fetches.length >= 2);
  assert.equal(JSON.parse(readFileSync(join(outDir, 'review-list.json'), 'utf8'))[0].id, 11);
});

// ---------- second review of #3046 ----------

const OLD = new Date(T0.getTime() - 100 * DAY);

test('refresh: a refusal by a stored source\'s host off the home host marks that row only; the institution is not blocked', async () => {
  const state = storedState(OLD, SCHEDULE);
  state.documents[0].url = 'https://docs-cdn.test/bank/fees.pdf';
  const { ctx } = setup({ 'https://docs-cdn.test/bank/fees.pdf': { status: 403 } }, [], state);
  const r = await refreshSources(ctx, INST);
  assert.equal(r.status, 'found');
  assert.equal(ctx.state.documents[0].refusedHost, 'docs-cdn.test');
  assert.equal(reviewList(ctx.state)[0].reason, 'source_host_refused');
  assert.ok(ctx.state.refusedHosts?.['docs-cdn.test'], 'the host is never asked again');
});

test('refresh: a redirect to an unrelated host that refuses marks the row, puts it on the review list, and is not asked again', async () => {
  const state = storedState(OLD, SCHEDULE);
  const { ctx, web } = setup({ [`${SITE}/docs/fee-schedule.pdf`]: { status: 302, headers: { location: 'https://elsewhere.test/f.pdf' } },
    'https://elsewhere.test/f.pdf': { status: 403 } }, [], state);
  await refreshSources(ctx, INST);
  const [doc] = ctx.state.documents;
  assert.equal(doc.refusedHost, 'elsewhere.test');
  assert.ok(doc.refusedAt);
  assert.equal(ctx.state.institutions['11'].sourceStatus, 'found', 'the institution itself is not blocked');
  const row = reviewList(ctx.state).find((x) => x.id === 11)!;
  assert.equal(row.reason, 'source_host_refused');
  assert.equal(row.refusedSources[0].host, 'elsewhere.test');
  assert.equal(visitFor(ctx.state, 11, T0, MAGELLAN_FIND_METHOD), 'fresh', 'a refused row is not fetched again');
  const n = web.requests.length;
  await refreshSources(ctx, INST);
  assert.equal(web.requests.length, n);
});

test('refresh: one stale row does not re-fetch the fresh ones', async () => {
  const state = storedState(OLD, SCHEDULE);
  state.documents.push({ ...state.documents[0], url: `${SITE}/checking`, role: 'supporting', contentKind: 'product_page',
    contentSha256: 'b'.repeat(64), fetchedAt: new Date(T0.getTime() - 5 * DAY).toISOString() });
  const { ctx, web } = setup({ [`${SITE}/docs/fee-schedule.pdf`]: SCHEDULE, [`${SITE}/checking`]: '<p>x</p>' }, [], state);
  await refreshSources(ctx, INST);
  assert.ok(web.paths().includes(`${SITE}/docs/fee-schedule.pdf`));
  assert.ok(!web.paths().includes(`${SITE}/checking`));
});

test('refresh: a page that now says noindex is not stored again; it is superseded and the institution searched again', async () => {
  const state = storedState(OLD, SCHEDULE);
  const { ctx } = setup({ [`${SITE}/docs/fee-schedule.pdf`]: { body: SCHEDULE, headers: { 'x-robots-tag': 'noindex' } }, [`${SITE}/`]: '<p>hi</p>' },
    [{ action: 'done', note: 'none' }], state);
  const r = await refreshSources(ctx, INST);
  assert.equal(r.visit, 'refresh_then_find');
  assert.match(r.visitReason!, /: /);
  assert.equal(ctx.state.documents.length, 1);
  assert.equal(ctx.state.documents[0].role, 'superseded');
  assert.match(ctx.state.documents[0].notes!, /not to be indexed/);
});

test('a page that says nofollow gives no candidates', async () => {
  const home = '<a href="/disclosures">Disclosures</a>';
  const { ctx, model } = setup({ [`${SITE}/`]: home,
    [`${SITE}/disclosures`]: '<meta name="robots" content="nofollow"><a href="/fee-schedule.pdf">Fee Schedule</a>' },
  [{ action: 'open', n: [1] }, { action: 'done', note: '' }]);
  const r = await findSources(ctx, INST);
  assert.doesNotMatch(model.requests[1].messages.at(-1)!.content, /fee-schedule\.pdf/);
  assert.match(model.requests[1].messages.at(-1)!.content, /not followed/);
  assert.ok(r.problems.some((p) => /nofollow/.test(p)));
});

test('the host the home page lands on is remembered as the institution\'s own', async () => {
  const { ctx } = setup({ [`${SITE}/`]: { status: 301, headers: { location: 'https://newname.test/' } }, 'https://newname.test/': '<p>hi</p>' },
    [{ action: 'done', note: '' }]);
  await findSources(ctx, INST);
  assert.deepEqual(ctx.state.institutions['11'].seenHosts, ['bank.test', 'newname.test']);
});

test('a site down or busy three runs in a row goes on the review list', async () => {
  let state: MagellanState = { institutions: {}, documents: [] };
  for (let run = 1; run <= 3; run++) {
    const { ctx } = setup({ [`${SITE}/`]: { status: 503 } }, [], state);
    await runMagellan(ctx, [INST]);
    state = ctx.state;
    assert.equal(state.institutions['11'].busyRuns, run);
    assert.equal(reviewList(state).length, run >= 3 ? 1 : 0);
  }
  assert.equal(reviewList(state)[0].reason, 'site_down_or_busy');
});

// ---------- third review of #3046 ----------

test('a host that refused in one run is never asked again in a later run, with when and for whom kept', async () => {
  const home = '<a href="/fee-schedule">Fee Schedule</a>';
  const pages: Record<string, Page> = {
    [`${SITE}/`]: home, [`${SITE}/fee-schedule`]: { status: 302, headers: { location: 'https://docs-host.test/f.pdf' } },
    'https://docs-host.test/f.pdf': { status: 403 },
    'https://cu.test/': '<a href="https://docs-host.test/cu-fees.pdf">Fee Schedule</a>',
  };
  const first = setup(pages, [store({ n: 1, contentKind: 'consumer_fee_schedule', role: 'primary' }), { action: 'done', note: '' }]);
  await runMagellan(first.ctx, [INST]);
  const kept = first.ctx.state.refusedHosts!['docs-host.test'];
  assert.equal(kept.institutionId, 11);
  assert.equal(kept.at, T0.toISOString());
  // A new run: a new fetcher that has never seen the host, the same state.
  const second = setup(pages, [store({ n: 1, contentKind: 'consumer_fee_schedule', role: 'primary' }), { action: 'done', note: '' }],
    loadState(first.outDir));
  await runMagellan(second.ctx, [{ id: 12, name: 'Test Credit Union', homeUrl: 'https://cu.test/' }]);
  assert.ok(!second.web.paths().some((p) => p.startsWith('https://docs-host.test/')), 'not asked again');
  assert.equal(second.ctx.state.institutions['12'].sourceStatus, 'not_published');
});

test('a stale source whose other host is busy or forbidden three runs in a row is no longer retried, and goes on the review list', async () => {
  const state = storedState(OLD, SCHEDULE);
  state.documents.push({ ...state.documents[0], url: 'https://cdn.test/rates.pdf', role: 'supporting', contentKind: 'rates_and_fees_sheet',
    contentSha256: 'c'.repeat(64) });
  let current = state;
  for (let run = 1; run <= 4; run++) {
    const { ctx, web } = setup({ [`${SITE}/docs/fee-schedule.pdf`]: SCHEDULE, 'https://cdn.test/robots.txt': 'User-agent: *\nDisallow: /' }, [], current);
    if (run > 1) ctx.state.documents[0].fetchedAt = OLD.toISOString(); // the schedule is stale again each run
    await refreshSources(ctx, INST);
    current = ctx.state;
    const row = current.documents.find((d) => d.url === 'https://cdn.test/rates.pdf')!;
    if (run <= 3) assert.equal(row.unavailableRuns, run);
    else assert.ok(!web.paths().includes('https://cdn.test/robots.txt'), 'the fourth run does not try it');
    const listed = reviewList(current).find((x) => x.id === 11);
    assert.equal(listed?.reason, run >= 3 ? 'source_host_unavailable' : undefined);
  }
});

test('an unavailable count starts over when the source is fetched again', async () => {
  const state = storedState(OLD, SCHEDULE);
  state.documents[0].unavailableRuns = 2;
  const { ctx } = setup({ [`${SITE}/docs/fee-schedule.pdf`]: SCHEDULE }, [], state);
  await refreshSources(ctx, INST);
  assert.equal(ctx.state.documents[0].unavailableRuns, 0);
});

// ---------- fourth review of #3046 ----------

test('a host that refused at a robots.txt redirect hop is kept, and a later run does not ask it', async () => {
  const pages: Record<string, Page> = {
    [`${SITE}/`]: '<a href="https://cdn.test/fees.pdf">Fee Schedule</a>',
    'https://cdn.test/robots.txt': { status: 302, headers: { location: 'https://hop.test/robots.txt' } },
    'https://hop.test/robots.txt': { status: 403, headers: { 'cf-mitigated': 'challenge' } },
    'https://cu.test/': '<a href="https://hop.test/cu-fees.pdf">Fee Schedule</a>', 'https://hop.test/cu-fees.pdf': SCHEDULE,
  };
  const first = setup(pages, [store({ n: 1, contentKind: 'consumer_fee_schedule', role: 'primary' }), { action: 'done', note: '' }]);
  await runMagellan(first.ctx, [INST]);
  assert.equal(first.ctx.state.refusedHosts!['hop.test'].institutionId, 11);
  assert.match(first.ctx.state.refusedHosts!['hop.test'].reason, /challenge/);
  const second = setup(pages, [store({ n: 1, contentKind: 'consumer_fee_schedule', role: 'primary' }), { action: 'done', note: '' }],
    loadState(first.outDir));
  await runMagellan(second.ctx, [{ id: 12, name: 'Test Credit Union', homeUrl: 'https://cu.test/' }]);
  assert.ok(!second.web.paths().some((p) => p.startsWith('https://hop.test/')), 'the hop host is not asked again');
});

test('nothing kept because another site refused: the review reason is source_host_refused, not not_published', async () => {
  const { ctx } = setup({ [`${SITE}/`]: '<a href="https://docs-host.test/f.pdf">Fee Schedule</a>', 'https://docs-host.test/f.pdf': { status: 403 } },
    [store({ n: 1, contentKind: 'consumer_fee_schedule', role: 'primary' }), { action: 'done', note: '' }]);
  await findSources(ctx, INST);
  assert.equal(ctx.state.institutions['11'].sourceStatus, 'not_published');
  assert.deepEqual(ctx.state.institutions['11'].refusedElsewhere, ['docs-host.test']);
  assert.equal(reviewList(ctx.state)[0].reason, 'source_host_refused');
});

test('a host stored as refused for a 429 in an earlier run is asked again', async () => {
  const { ctx, web } = setup({ [`${SITE}/`]: { status: 403 } }, [{ action: 'done' }]);
  ctx.state.refusedHosts = { 'bank.test': { at: '2026-12-08T00:00:00Z', institutionId: 11, reason: 'the site answered 429' } };
  await findSources(ctx, INST);
  assert.ok(web.paths().includes(`${SITE}/`), 'the home page is fetched again');
  ctx.state.refusedHosts = { 'bank.test': { at: '2026-12-08T00:00:00Z', institutionId: 11, reason: 'the site answered 403' } };
  const before = web.requests.length;
  await findSources(ctx, INST);
  assert.equal(web.requests.length, before, 'a 403 still stands');
});

test('a host stored for a 429 that now answers 403 is saved as refused, and the next run does not ask it', async () => {
  const { ctx, web } = setup({ [`${SITE}/`]: { status: 403 } }, [{ action: 'done' }]);
  ctx.state.refusedHosts = { 'bank.test': { at: '2026-12-08T00:00:00Z', institutionId: 11, reason: 'the site answered 429' } };
  await findSources(ctx, INST);
  assert.match(ctx.state.refusedHosts['bank.test'].reason, /403/);
  const before = web.requests.length;
  await findSources(ctx, INST);
  assert.equal(web.requests.length, before);
});

test('a host stored by an older run for a 403 on robots.txt is asked again', async () => {
  const { ctx, web } = setup({ [`${SITE}/`]: { status: 403 } }, [{ action: 'done' }]);
  ctx.state.refusedHosts = { 'bank.test': { at: '2026-12-08T00:00:00Z', institutionId: 11, reason: 'robots.txt at bank.test: the site answered 403' } };
  await findSources(ctx, INST);
  assert.ok(web.paths().includes(`${SITE}/`));
});
