// Magellan, the source finder. A model with one job (prompt.ts) chooses which public links are
// an institution's fee sources and labels them; its tools are plain code (fetcher.ts, links.ts,
// store.ts): fetch under robots.txt, read links and site maps, store each file with its date,
// hash, address, type and labels. A turn budget and a fetch budget bound each institution, and
// every model call goes through the one capped wrapper.

import type { Message, ModelClient } from '../model/wrapper.ts';
import type { Fetcher, FetchResult } from './fetcher.ts';
import { EXTENSION, extractLinks, feeScore, formatOf, isSitemapIndex, pageGlimpse, sitemapUrls } from './links.ts';
import { candidateLines, firstMessage, SYSTEM_PROMPT, type Candidate } from './prompt.ts';
import { CONTENT_KINDS, currentDocuments, saveFile, sha256, upsertDocument, type ContentKind,
  type DocumentRow, type InstitutionInput, type InstitutionState, type MagellanState, type Role } from './store.ts';

export const MAX_TURNS = 6;           // model calls per institution
export const MAX_FETCHES = 25;        // page and file requests per institution (robots.txt not counted)
export const MAX_REPLY_TOKENS = 1200;
export const MAX_CANDIDATES = 40;     // links shown to the model at a time
const MAX_SITEMAPS = 3;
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
  visit: string;
  status: InstitutionState['sourceStatus'];
  stored: { url: string; contentKind: string; role: string; format: string }[];
  problems: string[];      // every fetch that failed or was disallowed, with the reason
  turns: number;
  costUsd: number;
  fetches: number;
  note: string;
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
  refusal: string | null = null;
  disallowed = 0;          // addresses the model chose that robots.txt forbids

  ctx: MagellanContext;
  inst: InstitutionInput;
  shown = new Set<number>();

  constructor(ctx: MagellanContext, inst: InstitutionInput, visit: string) {
    this.ctx = ctx;
    this.inst = inst;
    this.report = { id: inst.id, visit, status: 'not_searched', stored: [], problems: [], turns: 0, costUsd: 0, fetches: 0, note: '' };
  }

  /** Every request goes through here, so the budget and refusals are counted in one place. */
  async get(url: string): Promise<FetchResult> {
    if (this.refusal) return { kind: 'refused', url, reason: this.refusal };
    if (this.report.fetches >= MAX_FETCHES) return { kind: 'failed', url, reason: `fetch budget of ${MAX_FETCHES} used` };
    this.report.fetches++;
    const r = await this.ctx.fetcher.get(url);
    if (r.kind === 'refused') this.refusal = r.reason;
    if (r.kind !== 'ok') this.report.problems.push(`${r.kind}: ${r.url}: ${r.reason}`);
    return r;
  }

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
    const queue = [...new Set([...(await this.ctx.fetcher.sitemapsOf(origin)), `${origin}/sitemap.xml`])];
    for (let i = 0; i < queue.length && i < MAX_SITEMAPS && !this.refusal; i++) {
      const r = await this.get(queue[i]);
      if (r.kind !== 'ok') continue;
      const urls = sitemapUrls(r.body.toString('utf8'));
      if (isSitemapIndex(urls)) {
        queue.push(...urls.sort((a, b) => feeScore({ url: b, text: '' }) - feeScore({ url: a, text: '' })));
        continue;
      }
      for (const u of urls) this.addCandidate(u, '', 'site map', ['site map'], 2);
    }
  }

  async open(ns: number[]): Promise<string> {
    const out: string[] = [];
    for (const n of ns.slice(0, MAX_OPEN)) {
      const c = this.cands.get(n);
      if (!c) { out.push(`[${n}] no such link`); continue; }
      const r = await this.get(c.url);
      if (r.kind === 'disallowed') this.disallowed++;
      if (r.kind !== 'ok') { out.push(`[${n}] not opened: ${r.reason}`); continue; }
      if (EXTENSION[formatOf(r.body, r.contentType)] !== 'html') {
        out.push(`[${n}] is a file (${r.contentType || 'unknown type'}), not a page; store it if it is a fee source`);
        continue;
      }
      const html = r.body.toString('utf8');
      for (const l of extractLinks(html, r.url)) this.addCandidate(l.url, l.text, `page [${n}]`, c.path, c.depth + 1);
      out.push(`[${n}] ${c.url}\n${pageGlimpse(html)}`);
    }
    return out.join('\n\n');
  }

  async store(docs: any[]): Promise<string> {
    const out: string[] = [];
    for (const d of docs.slice(0, MAX_STORE)) {
      const c = this.cands.get(Number(d?.n));
      if (!c) { out.push(`[${d?.n}] no such link`); continue; }
      const r = await this.get(c.url);
      if (r.kind === 'disallowed') this.disallowed++;
      if (r.kind !== 'ok') { out.push(`[${c.n}] not stored: ${r.reason}`); continue; }
      const row = this.saveRow(c, r, d);
      out.push(`[${c.n}] stored as ${row.format}, ${row.contentKind}, ${row.role}, ${r.body.length} bytes` +
        (/html/.test(row.mimeType) ? `\n${pageGlimpse(r.body.toString('utf8'), 600)}` : ''));
    }
    return out.join('\n\n');
  }

  saveRow(c: Candidate & { path: string[]; depth: number }, r: Extract<FetchResult, { kind: 'ok' }>, d: any): DocumentRow {
    const format = formatOf(r.body, r.contentType);
    const kind: ContentKind = CONTENT_KINDS.includes(d?.contentKind) ? d.contentKind : 'other';
    const schedule = kind === 'consumer_fee_schedule' || kind === 'combined_fee_schedule';
    let role: Role = kind === 'out_of_scope' || d?.role === 'out_of_scope' ? 'out_of_scope' : 'supporting';
    const notes: string[] = [];
    if (role !== 'out_of_scope' && schedule && (d?.role === 'primary' || !this.stored.some((s) => s.role === 'primary'))) {
      if (this.stored.some((s) => s.role === 'primary')) notes.push('labelled primary, but a primary was already stored in this run');
      else role = 'primary';
    }
    if (d?.role === 'primary' && !schedule) notes.push(`labelled primary, but a ${kind} cannot be the primary source`);
    if (format === 'js_page') notes.push('little text without running the page; needs a real browser (tier 3), not built yet');
    const row = upsertDocument(this.ctx.state, {
      institutionId: this.inst.id, url: r.url, fetchedAt: this.ctx.now().toISOString(), contentSha256: sha256(r.body),
      mimeType: r.contentType || 'application/octet-stream', storagePath: saveFile(this.ctx.outDir, r.body, EXTENSION[format]),
      format, contentKind: kind, role, linkStatus: c.foundOn === 'site map' ? 'unknown' : 'linked', fetchedVia: 'plain',
      printedDate: typeof d?.printedDate === 'string' && d.printedDate.trim() ? d.printedDate.trim() : null,
      clickPath: c.path.join(' > '), labelledBy: `magellan ${this.ctx.runId}`, notes: notes.join('; ') || null,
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
export async function findSources(ctx: MagellanContext, inst: InstitutionInput, visit = 'find'): Promise<InstitutionReport> {
  const s = new Session(ctx, inst, visit);
  const home = await s.get(inst.homeUrl);
  if (home.kind === 'ok') {
    const html = /html/.test(home.contentType) ? home.body.toString('utf8') : '';
    for (const l of extractLinks(html, home.url)) s.addCandidate(l.url, l.text, 'home page', ['home page'], 1);
    await s.readSitemaps(new URL(home.url).origin);
    if (!s.refusal) await converse(s, html);
  }
  return finish(s, home);
}

async function converse(s: Session, homeHtml: string) {
  const messages: Message[] = [{ role: 'user', content: firstMessage(s.inst.name, s.inst.homeUrl, s.nextCandidates(), pageGlimpse(homeHtml, 800)) }];
  for (let turn = 1; turn <= MAX_TURNS; turn++) {
    const text = await s.ask(messages);
    messages.push({ role: 'assistant', content: text });
    const reply = parseReply(text);
    if (reply?.action === 'done') { s.report.note = `done on turn ${turn}: ${reply.note}`.trim(); return; }
    let answer = !reply ? 'That was not one JSON object with "action" set to "open", "store" or "done". Reply with one JSON object only.'
      : reply.action === 'open' ? await s.open(reply.n) : await s.store(reply.docs);
    if (s.refusal) { s.report.note = `stopped on turn ${turn}: the site refused automated visitors`; return; }
    const more = s.nextCandidates();
    if (more.length) answer += `\n\nMore links (${more.length}):\n${candidateLines(more)}`;
    answer += `\n\nFetches left: ${MAX_FETCHES - s.report.fetches}. Turns left: ${MAX_TURNS - turn}.`;
    if (turn === MAX_TURNS - 1) answer += ' Your next reply is your last: store what you need, or say done.';
    messages.push({ role: 'user', content: answer });
  }
  s.report.note = `turn budget of ${MAX_TURNS} used`;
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
  const checked = `checked ${checkedAt}: home page ${home.kind}, ${s.cands.size} candidate links, ${report.fetches} fetches, ` +
    `${kept.length} sources stored, ${report.problems.length} problems`;
  ctx.state.institutions[String(inst.id)] = {
    id: inst.id, name: inst.name, websiteUrl: inst.homeUrl, findTier: tier, sourceStatus: report.status,
    sourceCheckedAt: checkedAt, sourceNotes: [why, checked, report.note].filter(Boolean).join('. '),
  };
  return report;
}

/** Re-fetch each stored source older than 90 days. Same bytes: the fetch date moves on. New bytes:
 * a new row with the labels carried over, the old one superseded. A source that is gone sends
 * the institution back to a full find. No model call unless that happens. */
export async function refreshSources(ctx: MagellanContext, inst: InstitutionInput): Promise<InstitutionReport> {
  const s = new Session(ctx, inst, 'refresh');
  const docs = currentDocuments(ctx.state, inst.id).filter((d) => d.fetchedVia === 'plain');
  for (const d of docs) {
    const r = await s.get(d.url);
    if (r.kind === 'refused') return finish(s, r);
    if (r.kind !== 'ok') {
      d.role = 'superseded';
      d.notes = [d.notes, `could not be fetched again at ${ctx.now().toISOString()}: ${r.reason}`].filter(Boolean).join('; ');
      return findSources(ctx, inst, `refresh, then find (${d.url}: ${r.reason})`);
    }
    const hash = sha256(r.body), now = ctx.now().toISOString();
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
      notes: changed ? null : d.notes,
    });
    s.report.stored.push({ url: row.url, contentKind: row.contentKind, role: row.role, format: row.format });
  }
  const known = ctx.state.institutions[String(inst.id)];
  known.sourceCheckedAt = ctx.now().toISOString();
  s.report.status = known.sourceStatus;
  s.report.note = `re-fetched ${docs.length} sources`;
  return s.report;
}
