// Magellan, the source finder. A model with one job (prompt.ts) chooses which public links are
// an institution's fee sources and labels them; its tools are plain code (fetcher.ts, links.ts,
// store.ts): fetch under robots.txt, read links and site maps, store each file with its date,
// hash, address, type and labels. A turn budget and a fetch budget bound each institution, and
// every model call goes through the one capped wrapper.

import { gunzipSync } from 'node:zlib';
import type { Message, ModelClient } from '../model/wrapper.ts';
import { MAX_BYTES, PRODUCT_TOKEN, type Fetcher, type FetchResult } from './fetcher.ts';
import { EXTENSION, extractLinks, feeScore, formatOf, isSitemapIndex, noindexReason, pageGlimpse, robotsDirective,
  sitemapUrls } from './links.ts';
import { candidateLines, deeperMessage, firstMessage, MAGELLAN_PROMPT_VERSION, SYSTEM_PROMPT, type Candidate } from './prompt.ts';
import { searchDeeper } from './deeper.ts';
import { onSite, registrableDomain, siteOf } from './site.ts';
import { CONTENT_KINDS, currentDocuments, isStale, saveFile, sha256, UNAVAILABLE_RUNS_FOR_REVIEW, upsertDocument, type ContentKind,
  type DocumentRow, type InstitutionInput, type InstitutionState, type MagellanState, type Role, newRefusal, scheduleAudiences, standingRefusal } from './store.ts';

/** The search code's version. Bump it when a change could reach a source the last search missed
 * (#3066: refusals block only the home host, the deeper search, the home site map always read). */
export const MAGELLAN_FIND_VERSION = 'magellan-find-4';
/** Stamped on each institution's search; a different one searches short results again (visitFor). */
export const MAGELLAN_FIND_METHOD = `${MAGELLAN_PROMPT_VERSION} ${MAGELLAN_FIND_VERSION}`;

export const MAX_TURNS = 6;           // model calls per institution
export const MAX_FETCHES = 25;        // page and file requests per institution (robots.txt not counted)
export const MAX_REPLY_TOKENS = 1200;
export const MAX_CANDIDATES = 40;     // links shown to the model at a time
export const MAX_SITEMAPS = 3;        // site map files read by the first search
const MAX_OPEN = 3, MAX_STORE = 5;

export interface MagellanContext {
  fetcher: Fetcher;
  client: ModelClient;
  model: string;
  runId: string;
  outDir: string;
  state: MagellanState;
  now: () => Date;
}

export interface InstitutionReport {
  id: number;
  visit: string;           // a stable kind: find, refind, refresh, refresh_then_find
  visitReason?: string;    // why, when the kind needs one
  status: InstitutionState['sourceStatus'];
  stored: { url: string; contentKind: string; role: string; format: string }[];
  problems: string[];      // every fetch that failed or was disallowed, with the reason
  turns: number;
  costUsd: number;
  fetches: number;
  note: string;
  deeper?: { sitemaps: number; pages: number; links: number }; // the deeper search, when it ran
}

type Reply = { action: 'open'; n: number[] } | { action: 'store'; docs: any[] } | { action: 'done'; note: string } | null;

/** The first JSON object in a reply, or null. */
export function parseReply(text: string): Reply {
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let obj: any;
  try { obj = JSON.parse(text.slice(start, end + 1)); } catch { return null; }
  if (obj?.action === 'open' && Array.isArray(obj.n)) return { action: 'open', n: obj.n.filter(Number.isInteger) };
  if (obj?.action === 'store' && Array.isArray(obj.docs)) return { action: 'store', docs: obj.docs };
  if (obj?.action === 'done') return { action: 'done', note: typeof obj.note === 'string' ? obj.note : '' };
  return null;
}

/** One institution's working session: its candidates, budgets and what happened. */
class Session {
  cands = new Map<number, Candidate & { path: string[]; depth: number }>();
  byUrl = new Map<string, number>();
  stored: DocumentRow[] = [];
  depthOf = new Map<DocumentRow, number>();
  report: InstitutionReport;
  refusal: string | null = null;   // the institution's own site refused: blocked for automation
  ownBusy: string | null = null;   // the institution's own site is down or busy: try next run
  disallowed = 0;                  // addresses the model chose that robots.txt forbids
  disallowedUrls = new Set<string>(); // and which ones
  otherRefusals = new Set<string>(); // other hosts that refused a source the model chose
  ownHosts: Set<string>;             // every host the institution was seen on (memory only)
  homeHosts: Set<string>;            // its configured home host, and landing hosts on its domain (kept)
  runHomeHosts = new Set<string>();  // a landing host on another domain: home for this run only

  ctx: MagellanContext;
  inst: InstitutionInput;
  shown = new Set<number>();
  fetched = new Set<string>();       // addresses asked for in this session
  sitemapQueue: string[] = [];
  sitemapsRead = 0;
  sitemapsSeen = new Set<string>();  // site map addresses asked for or landed on

  constructor(ctx: MagellanContext, inst: InstitutionInput, visit: string, visitReason?: string) {
    this.ctx = ctx;
    this.inst = inst;
    const prev = ctx.state.institutions[String(inst.id)];
    // Only the home host (and where the home page landed) speaks for the institution: a refusal
    // or outage there blocks or pauses it. Any other host, a subdomain too, is skipped on its own.
    // Only landing hosts on the configured home host's registrable domain are kept across runs.
    const domain = registrableDomain(inst.homeUrl);
    this.homeHosts = new Set([siteOf(inst.homeUrl),
      ...(prev?.homeHosts ?? []).filter((h) => registrableDomain(h) === domain)]);
    this.ownHosts = new Set([...this.homeHosts, ...(prev?.seenHosts ?? []),
      ...ctx.state.documents.filter((d) => d.institutionId === inst.id && !d.refusedAt).map((d) => siteOf(d.url))]);
    // Hosts that refused in earlier runs are never asked again, also as a redirect hop.
    for (const host of Object.keys(ctx.state.refusedHosts ?? {})) {
      const h = standingRefusal(ctx.state, host);
      if (h && !ctx.fetcher.refusedHosts.has(host)) ctx.fetcher.refusedHosts.set(host, `${h.reason}, at ${h.at} (institution ${h.institutionId})`);
    }
    this.report = { id: inst.id, visit, ...(visitReason ? { visitReason } : {}), status: 'not_searched', stored: [], problems: [], turns: 0, costUsd: 0, fetches: 0, note: '' };
  }

  /** Keeps the own hosts and the run of down-or-busy runs in the institution's state. */
  remember(): void {
    const inst = this.ctx.state.institutions[String(this.inst.id)];
    if (!inst) return;
    for (const d of this.stored) this.ownHosts.add(siteOf(d.url));
    inst.seenHosts = [...this.ownHosts].sort();
    inst.homeHosts = [...this.homeHosts].sort();
    inst.busyRuns = this.ownBusy ? (inst.busyRuns ?? 0) + 1 : 0;
  }

  /** The institution's home host, without "www.". A subdomain is not the home host. */
  isHome(host: string): boolean {
    const h = siteOf(`https://${host}`);
    return this.homeHosts.has(h) || this.runHomeHosts.has(h);
  }

  /** The same site as the home page: the home host or one of its subdomains. */
  isSameSite(url: string): boolean {
    return [...this.homeHosts, ...this.runHomeHosts].some((o) => onSite(url, o));
  }

  /** Where the home page landed: kept as home when on the configured domain, else this run only. */
  landedOn(url: string): void {
    this.ownHosts.add(siteOf(url));
    const same = registrableDomain(url) === registrableDomain(this.inst.homeUrl);
    (same ? this.homeHosts : this.runHomeHosts).add(siteOf(url));
  }

  /** Every request goes through here, so the budget and refusals are counted in one place. A
   * refusal or outage of the home host stops the work on the institution; one of any other host
   * (a subdomain or a document host) only skips that source, and the host is never asked again.
   * Any refusal on the way to the home page is the institution's own. */
  async get(url: string, home = false): Promise<FetchResult> {
    if (this.refusal) return { kind: 'refused', url, host: '', reason: this.refusal };
    if (this.report.fetches >= MAX_FETCHES) {
      this.report.problems.push(`not fetched: ${url}: fetch budget of ${MAX_FETCHES} used`);
      return { kind: 'failed', url, reason: `fetch budget of ${MAX_FETCHES} used` };
    }
    const known = standingRefusal(this.ctx.state, hostOf(url));
    let r: FetchResult;
    if (known) {
      r = { kind: 'refused', url, host: hostOf(url),
        reason: `${known.reason}, at ${known.at} (institution ${known.institutionId}); not asked again` };
    } else {
      this.report.fetches++;
      this.fetched.add(url);
      r = await this.ctx.fetcher.get(url);
    }
    // Every host the fetcher saw refuse (a robots.txt redirect hop too) is kept for later runs.
    for (const [host, reason] of this.ctx.fetcher.refusedHosts) {
      if (newRefusal(this.ctx.state, host, reason)) {
        (this.ctx.state.refusedHosts ??= {})[host] = { at: this.ctx.now().toISOString(), institutionId: this.inst.id, reason };
      }
    }
    if (r.kind === 'ok' && home) this.landedOn(r.url);
    const own = (r.kind === 'refused' || r.kind === 'busy') && (home || this.isHome(r.host));
    if (r.kind === 'refused' && !own) this.otherRefusals.add(r.host);
    if (r.kind === 'refused' && own) this.refusal = `host ${r.host}: ${r.reason}`;
    if (r.kind === 'busy' && own) this.ownBusy = `host ${r.host}: ${r.reason}`;
    if (r.kind !== 'ok') {
      const other = (r.kind === 'refused' || r.kind === 'busy') && !own ? ' (another site; this source skipped)' : '';
      this.report.problems.push(`${r.kind}: ${r.url}: ${r.reason}${other}`);
    }
    return r;
  }

  stopped(): boolean { return Boolean(this.refusal || this.ownBusy); }

  addCandidate(url: string, text: string, foundOn: string, path: string[], depth: number) {
    const score = feeScore({ url, text });
    if (!score || this.byUrl.has(url)) return;
    const n = this.cands.size + 1;
    this.cands.set(n, { n, url, text, foundOn, score, path: [...path, text || url], depth });
    this.byUrl.set(url, n);
  }

  /** The best links not shown before, at most MAX_CANDIDATES. */
  nextCandidates(): Candidate[] {
    const fresh = [...this.cands.values()].filter((c) => !this.shown.has(c.n)).sort((a, b) => b.score - a.score || a.n - b.n);
    const pick = fresh.slice(0, MAX_CANDIDATES);
    pick.forEach((c) => this.shown.add(c.n));
    return pick;
  }

  async readSitemaps(origin: string) {
    // The site maps robots.txt names, then always the home site's /sitemap.xml: a named one may
    // fail, refuse, be partial (news only), be empty or be a soft-404 page. When /sitemap.xml
    // redirects to a site map already read, its contents are not read twice.
    this.sitemapQueue = [...new Set([...(await this.ctx.fetcher.sitemapsOf(origin)), `${origin}/sitemap.xml`])];
    await this.readMoreSitemaps(MAX_SITEMAPS, false);
  }

  /** Reads queued site maps until `upTo` have been read in all. With `sameSiteOnly`, only site
   * maps and addresses on the home page's own site are used (the deeper search). Returns how
   * many site map files this call fetched. */
  async readMoreSitemaps(upTo: number, sameSiteOnly: boolean): Promise<number> {
    let read = 0;
    const queue = this.sitemapQueue;
    while (this.sitemapsRead < upTo && queue.length && !this.stopped()) {
      const next = queue.shift()!;
      if (this.sitemapsSeen.has(next) || (sameSiteOnly && !this.isSameSite(next))) continue;
      this.sitemapsSeen.add(next);
      this.sitemapsRead++;
      read++;
      const r = await this.get(next);
      if (r.kind !== 'ok') continue;
      // A redirect to a site map already read (the same index listed twice) is not read again.
      if (r.url !== next && this.sitemapsSeen.has(r.url)) continue;
      this.sitemapsSeen.add(r.url);
      let xml: string;
      try {
        const zipped = r.body[0] === 0x1f && r.body[1] === 0x8b;
        xml = (zipped ? gunzipSync(r.body, { maxOutputLength: MAX_BYTES }) : r.body).toString('utf8');
      } catch (err) {
        this.report.problems.push(`failed: ${r.url}: a zipped site map that could not be opened (${(err as Error).message})`);
        continue;
      }
      const urls = sitemapUrls(xml);
      if (isSitemapIndex(urls)) {
        queue.push(...urls.sort((a, b) => feeScore({ url: b, text: '' }) - feeScore({ url: a, text: '' })));
        continue;
      }
      for (const u of urls) if (!sameSiteOnly || this.isSameSite(u)) this.addCandidate(u, '', 'site map', ['site map'], 2);
    }
    return read;
  }

  async open(ns: number[]): Promise<string> {
    const out: string[] = [];
    for (const n of ns.slice(0, MAX_OPEN)) {
      const c = this.cands.get(n);
      if (!c) { out.push(`[${n}] no such link`); continue; }
      const r = await this.get(c.url);
      if (r.kind === 'disallowed') { this.disallowed++; this.disallowedUrls.add(c.url); }
      if (r.kind !== 'ok') { out.push(`[${n}] not opened: ${r.reason}`); continue; }
      if (EXTENSION[formatOf(r.body, r.contentType)] !== 'html') {
        out.push(`[${n}] is a file (${r.contentType || 'unknown type'}), not a page; store it if it is a fee source`);
        continue;
      }
      const html = r.body.toString('utf8');
      const nofollow = this.followLinks(r, html, `page [${n}]`, c.path, c.depth + 1);
      out.push(`[${n}] ${c.url}${nofollow ? ` (its links are not followed: ${nofollow})` : ''}\n${pageGlimpse(html)}`);
    }
    return out.join('\n\n');
  }

  /** Adds a page's links as candidates, unless the page says nofollow. Returns that reason, if any. */
  followLinks(r: Extract<FetchResult, { kind: 'ok' }>, html: string, foundOn: string, path: string[], depth: number): string | null {
    const nofollow = robotsDirective('nofollow', r.headers, r.body, PRODUCT_TOKEN, true);
    if (nofollow) { this.report.problems.push(`nofollow: ${r.url}: ${nofollow}; its links are not used`); return nofollow; }
    for (const l of extractLinks(html, r.url)) this.addCandidate(l.url, l.text, foundOn, path, depth);
    return null;
  }

  async store(docs: any[]): Promise<string> {
    const out: string[] = [];
    for (const d of docs.slice(0, MAX_STORE)) {
      const c = this.cands.get(Number(d?.n));
      if (!c) { out.push(`[${d?.n}] no such link`); continue; }
      const r = await this.get(c.url);
      if (r.kind === 'disallowed') { this.disallowed++; this.disallowedUrls.add(c.url); }
      if (r.kind !== 'ok') { out.push(`[${c.n}] not stored: ${r.reason}`); continue; }
      const noindex = noindexReason(r.headers, r.body, PRODUCT_TOKEN, /html/.test(r.contentType));
      if (noindex) {
        this.report.problems.push(`noindex: ${r.url}: ${noindex}; not stored`);
        out.push(`[${c.n}] not stored: ${noindex}`);
        continue;
      }
      const twin = this.stored.find((x) => x.contentSha256 === sha256(r.body));
      if (twin) { out.push(`[${c.n}] not stored again: the same file as ${twin.url}`); continue; }
      const row = this.saveRow(c, r, d);
      out.push(`[${c.n}] stored as ${row.format}, ${row.contentKind}, ${row.role}, ${r.body.length} bytes` +
        (/html/.test(row.mimeType) ? `\n${pageGlimpse(r.body.toString('utf8'), 600)}` : ''));
    }
    return out.join('\n\n');
  }

  saveRow(c: Candidate & { path: string[]; depth: number }, r: Extract<FetchResult, { kind: 'ok' }>, d: any): DocumentRow {
    const format = formatOf(r.body, r.contentType);
    const kind: ContentKind = CONTENT_KINDS.includes(d?.contentKind) ? d.contentKind : 'other';
    const audiences = scheduleAudiences(kind);
    let role: Role = kind === 'out_of_scope' || d?.role === 'out_of_scope' ? 'out_of_scope' : 'supporting';
    const notes: string[] = [];
    // One primary per audience in a run: a schedule is primary when it covers an audience no
    // primary stored in this run covers yet (a combined one after a consumer one still covers business).
    const taken = audiences.filter((a) => this.stored.some((x) => x.role === 'primary' && scheduleAudiences(x.contentKind).includes(a)));
    if (role !== 'out_of_scope' && audiences.length) {
      if (taken.length === audiences.length) notes.push(`a ${taken.join(' and ')} schedule was already stored in this run; kept as supporting`);
      else role = 'primary';
    }
    if (d?.role === 'primary' && !audiences.length) notes.push(`labelled primary, but a ${kind} cannot be a primary source`);
    if (format === 'js_page') notes.push('little text without running the page; needs a real browser (tier 3), not built yet');
    const row = upsertDocument(this.ctx.state, {
      institutionId: this.inst.id, url: r.url, fetchedAt: this.ctx.now().toISOString(), contentSha256: sha256(r.body),
      mimeType: r.contentType || 'application/octet-stream', storagePath: saveFile(this.ctx.outDir, r.body, EXTENSION[format]),
      format, contentKind: kind, role, linkStatus: c.foundOn === 'site map' ? 'unknown' : 'linked', fetchedVia: 'plain',
      printedDate: typeof d?.printedDate === 'string' && d.printedDate.trim() ? d.printedDate.trim() : null,
      clickPath: c.path.join(' > '), labelledBy: `magellan ${this.ctx.runId}`, notes: notes.join('; ') || null,
      storedInRun: this.ctx.runId,
    });
    this.stored.push(row);
    this.depthOf.set(row, c.depth);
    this.report.stored.push({ url: row.url, contentKind: row.contentKind, role: row.role, format: row.format });
    return row;
  }

  async ask(messages: Message[]): Promise<string> {
    const res = await this.ctx.client.call({ agent: 'magellan', runId: this.ctx.runId, model: this.ctx.model,
      system: SYSTEM_PROMPT, messages: [...messages], maxTokens: MAX_REPLY_TOKENS });
    this.report.turns++;
    this.report.costUsd += res.costUsd;
    return res.text;
  }
}

/** Find, fetch and store one institution's fee sources. Updates `ctx.state` and returns a report. */
export async function findSources(ctx: MagellanContext, inst: InstitutionInput, visit = 'find',
  visitReason?: string): Promise<InstitutionReport> {
  const s = new Session(ctx, inst, visit, visitReason);
  const home = await s.get(inst.homeUrl, true);
  if (home.kind === 'ok') {
    const html = /html/.test(home.contentType) ? home.body.toString('utf8') : '';
    if (html) s.followLinks(home, html, 'home page', ['home page'], 1);
    await s.readSitemaps(new URL(home.url).origin);
    if (!s.stopped()) await converse(s, html);
  }
  return finish(s, home);
}

/** The search: the model's turns, then, when no fee schedule was stored and turns are left, the
 * deeper search in plain code, whose new links go back to the model in the same conversation and
 * the same turn budget. */
async function converse(s: Session, homeHtml: string) {
  const messages: Message[] = [{ role: 'user', content: firstMessage(s.inst.name, s.inst.homeUrl, s.nextCandidates(), pageGlimpse(homeHtml, 800)) }];
  const next = await talk(s, messages, 1);
  const covered = new Set(s.stored.filter((d) => d.role === 'primary').flatMap((d) => scheduleAudiences(d.contentKind)));
  if (next > MAX_TURNS || s.stopped() || (covered.has('consumer') && covered.has('business'))) return;
  const d = await searchDeeper(s, MAX_SITEMAPS);
  s.report.deeper = { sitemaps: d.sitemaps, pages: d.pages, links: d.found.length };
  if (!d.found.length || s.stopped()) return;
  messages.push({ role: 'user', content: deeperMessage(d.found, MAX_FETCHES - s.report.fetches, MAX_TURNS - next + 1) });
  await talk(s, messages, next);
}

/** The model's turns from `first` on. Returns the next turn number (over MAX_TURNS when used up). */
async function talk(s: Session, messages: Message[], first: number): Promise<number> {
  for (let turn = first; turn <= MAX_TURNS; turn++) {
    const text = await s.ask(messages);
    messages.push({ role: 'assistant', content: text });
    const reply = parseReply(text);
    if (reply?.action === 'done') {
      s.report.note = [s.report.note, `done on turn ${turn}: ${reply.note}`.trim()].filter(Boolean).join('; ');
      return turn + 1;
    }
    let answer = !reply ? 'That was not one JSON object with "action" set to "open", "store" or "done". Reply with one JSON object only.'
      : reply.action === 'open' ? await s.open(reply.n) : await s.store(reply.docs);
    if (s.refusal) { s.report.note = `stopped on turn ${turn}: the site refused automated visitors`; return MAX_TURNS + 1; }
    if (s.ownBusy) { s.report.note = `stopped on turn ${turn}: the site is down or busy`; return MAX_TURNS + 1; }
    const more = s.nextCandidates();
    if (more.length) answer += `\n\nMore links (${more.length}):\n${candidateLines(more)}`;
    answer += `\n\nFetches left: ${MAX_FETCHES - s.report.fetches}. Turns left: ${MAX_TURNS - turn}.`;
    if (turn === MAX_TURNS - 1) answer += ' Your next reply is your last: store what you need, or say done.';
    messages.push({ role: 'user', content: answer });
  }
  s.report.note = [s.report.note, `turn budget of ${MAX_TURNS} used`].filter(Boolean).join('; ');
  return MAX_TURNS + 1;
}

/** Sets the institution's status from what happened, in plain code. */
function finish(s: Session, home: FetchResult): InstitutionReport {
  const { ctx, inst, report } = s;
  const checkedAt = ctx.now().toISOString();
  const kept = s.stored.filter((d) => d.role !== 'out_of_scope');
  const primary = kept.find((d) => d.role === 'primary');
  let tier: InstitutionState['findTier'] = null;
  let why: string;
  if (s.refusal) {
    report.status = 'blocked_for_automation';
    why = `the site refused automated visitors (${s.refusal}); not retried. A person can supply the source`;
  } else if (home.kind !== 'ok') {
    report.status = home.kind === 'disallowed' ? 'blocked_for_automation' : 'not_searched';
    why = home.kind === 'disallowed' ? 'robots.txt disallows the home page; a person can supply the source'
      : `the home page could not be fetched (${home.reason}); tried again next run`;
  } else if (s.ownBusy && !primary) {
    report.status = 'not_searched';
    why = `the site went down or busy during the search (${s.ownBusy}); searched again next run`;
  } else if (primary) {
    report.status = 'found';
    tier = s.depthOf.get(primary) === 1 ? 1 : 2;
    why = `primary source found ${tier === 1 ? 'from a home page link' : 'by crawling'}`;
  } else if (kept.length) {
    report.status = 'assembled'; tier = 4;
    why = 'no single fee schedule; partial sources stored';
  } else if (s.disallowed) {
    report.status = 'blocked_for_automation';
    why = `robots.txt disallows ${s.disallowed} of the addresses chosen; a person can supply the source`;
  } else {
    report.status = 'not_published'; tier = 5;
    why = 'no fee source found; checked again after 90 days';
  }
  // A search again that keeps nothing usable, short of the site saying no, does not undo what an
  // earlier search stored: those sources stay current, so the status says so and they stay on
  // the 90-day refresh. An earlier source whose host has refused (in any run), or that robots.txt
  // now forbids, does not count: it is marked, and the outcome above stands.
  const prev = ctx.state.institutions[String(inst.id)];
  const siteSaidNo = Boolean(s.refusal) || home.kind === 'disallowed';
  const refusedEarlier = new Set<string>();
  const earlier = !kept.length && !siteSaidNo ? usableEarlier(s, refusedEarlier, checkedAt) : [];
  if (earlier.length) {
    const hadPrimary = earlier.some((d) => d.role === 'primary');
    const cause = report.status === 'not_published' ? 'no new fee source found' : why;
    why = `this search stored nothing new (${cause}); the ${earlier.length} earlier sources stay current ` +
      'and are re-fetched after 90 days';
    report.status = hadPrimary ? 'found' : 'assembled';
    const oldTier = prev?.sourceStatus === 'found' ? prev.findTier : null;
    tier = !hadPrimary ? 4 : oldTier === 1 || oldTier === 2 ? oldTier : 2;
  }
  // A search cut short (the home page or the site down or busy) did not run the method: no stamp,
  // so the next run tries it again.
  const ranMethod = siteSaidNo || (home.kind === 'ok' && !s.ownBusy);
  const checked = `checked ${checkedAt}: home page ${home.kind}, ${s.cands.size} candidate links, ${report.fetches} fetches, ` +
    `${kept.length} sources stored, ${report.problems.length} problems`;
  ctx.state.institutions[String(inst.id)] = {
    id: inst.id, name: inst.name, websiteUrl: inst.homeUrl, findTier: tier, sourceStatus: report.status,
    sourceCheckedAt: checkedAt, sourceNotes: [why, checked, report.note].filter(Boolean).join('. '),
    findMethod: ranMethod ? MAGELLAN_FIND_METHOD : prev?.findMethod,
    seenHosts: prev?.seenHosts, busyRuns: prev?.busyRuns,
    // Nothing kept, and another site refused a source: a person should look, not "not published".
    refusedElsewhere: !kept.length && !earlier.length && (s.otherRefusals.size || refusedEarlier.size)
      ? [...new Set([...s.otherRefusals, ...refusedEarlier])].sort() : undefined,
  };
  s.remember();
  return report;
}

/** The current sources an earlier search stored that may still be used: not refused by their
 * host (marked now when the host refused in any run) and not now forbidden by robots.txt
 * (superseded, noted). The hosts that refused go into `refused`. */
function usableEarlier(s: Session, refused: Set<string>, at: string): DocumentRow[] {
  return currentDocuments(s.ctx.state, s.inst.id).filter((d) => {
    const host = hostOf(d.url);
    if (d.refusedAt || standingRefusal(s.ctx.state, host) || s.otherRefusals.has(host)) {
      if (!d.refusedAt) {
        d.refusedAt = at;
        d.refusedHost = host;
        d.notes = [d.notes, `the host ${host} has refused automated visitors; not asked again; on the review list`]
          .filter(Boolean).join('; ');
      }
      refused.add(d.refusedHost ?? host);
      return false;
    }
    if (s.disallowedUrls.has(d.url)) {
      d.role = 'superseded';
      d.notes = [d.notes, `robots.txt now disallows it (${at}); not used`].filter(Boolean).join('; ');
      return false;
    }
    return true;
  });
}

/** Re-fetch each stored source older than 90 days; fresher ones are left alone. Same bytes: the
 * fetch date moves on. New bytes: a new row with the labels carried over, the old one superseded.
 * A source the site says is gone (404, 410), or that now says noindex, is superseded and sends the
 * institution back to a full find. A refusal by the home host blocks it. A refusal by any other
 * host (a subdomain, a document host, a redirect elsewhere) marks that row, so it is not asked
 * again and sits on the review list. Anything else (busy, forbidden, out of budget) leaves the row as it is,
 * noted, to be tried next run. No model call unless a full find follows. */
export async function refreshSources(ctx: MagellanContext, inst: InstitutionInput): Promise<InstitutionReport> {
  const s = new Session(ctx, inst, 'refresh');
  const docs = currentDocuments(ctx.state, inst.id).filter((d) => isStale(d, ctx.now()));
  let refreshed = 0;
  for (const d of docs) {
    const r = await s.get(d.url);
    const now = ctx.now().toISOString();
    if (s.refusal) return finish(s, r);
    if (r.kind === 'refused') {
      d.refusedAt = now;
      d.refusedHost = r.host;
      d.notes = [d.notes, `the host ${r.host} refused automated visitors at ${now}; not asked again; on the review list`].filter(Boolean).join('; ');
      continue;
    }
    const noindex = r.kind === 'ok' ? noindexReason(r.headers, r.body, PRODUCT_TOKEN, /html/.test(r.contentType)) : null;
    if (r.kind === 'gone' || noindex) {
      const why = noindex ?? (r.kind === 'gone' ? r.reason : '');
      if (noindex) s.report.problems.push(`noindex: ${r.url}: ${noindex}; not stored`);
      d.role = 'superseded';
      d.notes = [d.notes, `${noindex ? 'now asks not to be indexed' : 'gone'} at ${now}: ${why}`].filter(Boolean).join('; ');
      return findSources(ctx, inst, 'refresh_then_find', `${d.url}: ${why}`);
    }
    // Counted for a host other than the home host (an outage of the home host is busyRuns).
    if (r.kind === 'disallowed' || (r.kind === 'busy' && !s.isHome(r.host))) {
      d.unavailableRuns = (d.unavailableRuns ?? 0) + 1;
      if (d.unavailableRuns >= UNAVAILABLE_RUNS_FOR_REVIEW) {
        d.notes = [d.notes, `unavailable ${d.unavailableRuns} runs in a row (${r.reason}); no longer retried; on the review list`].filter(Boolean).join('; ');
      }
    }
    if (r.kind !== 'ok') continue; // listed in report.problems; the row is left unchanged
    d.unavailableRuns = 0;
    const hash = sha256(r.body);
    const changed = hash !== d.contentSha256;
    const format = changed ? formatOf(r.body, r.contentType) : d.format;
    const role = d.role;
    if (changed) {
      d.role = 'superseded';
      d.notes = [d.notes, `content changed; new version fetched ${now}`].filter(Boolean).join('; ');
    }
    const row = upsertDocument(ctx.state, {
      ...d, role, url: r.url, fetchedAt: now, contentSha256: hash, mimeType: r.contentType || d.mimeType, format,
      storagePath: changed ? saveFile(ctx.outDir, r.body, EXTENSION[format]) : d.storagePath,
      labelledBy: changed ? `magellan ${ctx.runId} (labels carried from the version fetched ${d.fetchedAt})` : d.labelledBy,
      notes: changed ? null : d.notes, storedInRun: ctx.runId,
    });
    refreshed++;
    s.report.stored.push({ url: row.url, contentKind: row.contentKind, role: row.role, format: row.format });
  }
  const known = ctx.state.institutions[String(inst.id)];
  known.sourceCheckedAt = ctx.now().toISOString();
  s.remember();
  s.report.status = known.sourceStatus;
  s.report.note = `re-fetched ${refreshed} of ${docs.length} stale sources` +
    (refreshed < docs.length ? '; the rest are left as they were (see problems)' : '');
  return s.report;
}

function hostOf(url: string): string {
  try { return new URL(url).host; } catch { return ''; }
}
