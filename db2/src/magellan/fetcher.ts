// Magellan's fetcher: plain code, no model. Every request it makes is a GET of a public address,
// with an honest User-Agent, no cookies, no forms and no sign-in. Before any page of a host it
// reads that host's robots.txt and obeys it. Requests to one host are spaced out. A site that
// says no (401, 403, 429 or a bot challenge) is a refusal: the fetcher stops there and the host
// is never asked again in this run. Every request is logged, so nothing is dropped silently.

import { ALLOW_ALL, parseRobots, type Robots } from './robots.ts';

export interface HttpResponse { status: number; headers: Record<string, string>; body: Buffer }
/** One GET, no redirects followed. Tests pass a fake; the CLI passes `nodeHttpGet`. */
export type HttpGet = (url: string, headers: Record<string, string>) => Promise<HttpResponse>;

export type FetchResult =
  | { kind: 'ok'; url: string; status: number; contentType: string; body: Buffer }
  | { kind: 'refused'; url: string; reason: string }      // the site said no to automated visitors
  | { kind: 'disallowed'; url: string; reason: string }   // robots.txt says not to fetch this address
  | { kind: 'failed'; url: string; reason: string };      // gone, broken or unreachable

export interface FetchLogEntry { time: string; url: string; status: number | null; outcome: string }

type RobotsAnswer = { robots: Robots } | { refused: string } | { unreachable: true };

export const PRODUCT_TOKEN = 'FeeInsightDB2-Magellan';
export const MIN_GAP_MS = 2000;          // at least this long between two requests to one host
export const MAX_CRAWL_DELAY_SEC = 60;   // a longer robots Crawl-delay is a refusal in practice
export const MAX_REDIRECTS = 5;
export const MAX_BYTES = 25 * 1024 * 1024;
const REFUSAL_STATUSES = new Set([401, 403, 429]);
// Generic signs of a bot check or challenge page. Never site-specific.
const CHALLENGE = /captcha|are you a (human|robot)|verify you are human|access denied|request unsuccessful|enable javascript and cookies to continue|bot detection|unusual traffic/i;

export function userAgent(contact: string): string {
  if (!contact.trim()) throw new Error('the User-Agent needs a contact (an email or web address for the operator)');
  return `${PRODUCT_TOKEN}/1.0 (fee schedule research; public pages only; obeys robots.txt; contact ${contact.trim()})`;
}

/** Why a response is a refusal, or null when it is not one. */
export function refusalReason(res: HttpResponse): string | null {
  if (REFUSAL_STATUSES.has(res.status)) return `the site answered ${res.status}`;
  if (res.headers['cf-mitigated'] || res.headers['x-amzn-waf-action']) return 'the site answered with a bot challenge';
  const type = res.headers['content-type'] ?? '';
  if ((res.status === 503 || /html/i.test(type)) && res.body.length < 20_000 && CHALLENGE.test(res.body.toString('latin1'))) {
    return 'the site answered with a bot check page';
  }
  return null;
}

export interface FetcherOptions {
  http: HttpGet;
  userAgent: string;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

export function createFetcher(opts: FetcherOptions) {
  const robotsByOrigin = new Map<string, Promise<RobotsAnswer>>();
  const nextSlot = new Map<string, number>();
  const refusedHosts = new Map<string, string>();
  const log: FetchLogEntry[] = [];
  const headers = { 'user-agent': opts.userAgent, accept: '*/*' };

  /** Waits for this host's turn. Turns are handed out in order, so parallel callers queue up. */
  async function turn(host: string, gapMs: number) {
    const at = Math.max(opts.now(), nextSlot.get(host) ?? 0);
    nextSlot.set(host, at + gapMs);
    const wait = at - opts.now();
    if (wait > 0) await opts.sleep(wait);
  }

  async function raw(url: string, gapMs: number): Promise<HttpResponse | null> {
    await turn(new URL(url).host, gapMs);
    try {
      const res = await opts.http(url, headers);
      log.push({ time: new Date(opts.now()).toISOString(), url, status: res.status, outcome: 'answered' });
      return res;
    } catch (err) {
      log.push({ time: new Date(opts.now()).toISOString(), url, status: null, outcome: `no answer: ${(err as Error).message}` });
      return null;
    }
  }

  /** robots.txt for one origin, read once per run. 4xx means none (allow all), except a refusal;
   * no answer or 5xx means the host cannot be checked, so nothing on it is fetched. */
  function robotsFor(origin: string): Promise<RobotsAnswer> {
    let p = robotsByOrigin.get(origin);
    if (!p) {
      p = (async () => {
        const res = await raw(`${origin}/robots.txt`, MIN_GAP_MS);
        if (!res || res.status >= 500) return { unreachable: true };
        const refused = refusalReason(res);
        if (refused) return { refused: `robots.txt: ${refused}` };
        if (res.status >= 300) return { robots: ALLOW_ALL }; // none there (4xx), or moved and not followed
        const robots = parseRobots(res.body.toString('utf8'), PRODUCT_TOKEN);
        if ((robots.crawlDelaySec ?? 0) > MAX_CRAWL_DELAY_SEC) {
          return { refused: `robots.txt asks for ${robots.crawlDelaySec} s between requests` };
        }
        return { robots };
      })();
      robotsByOrigin.set(origin, p);
    }
    return p;
  }

  async function get(start: string): Promise<FetchResult> {
    let url = start;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let u: URL;
      try { u = new URL(url); } catch { return { kind: 'failed', url, reason: 'not a web address' }; }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return { kind: 'failed', url, reason: 'not a web address' };
      if (u.username || u.password) return { kind: 'failed', url, reason: 'the address carries a sign-in; not fetched' };
      const refusedBefore = refusedHosts.get(u.host);
      if (refusedBefore) return { kind: 'refused', url, reason: `${refusedBefore} (earlier in this run)` };
      const answer = await robotsFor(u.origin);
      if ('refused' in answer) { refusedHosts.set(u.host, answer.refused); return { kind: 'refused', url, reason: answer.refused }; }
      if ('unreachable' in answer) return { kind: 'failed', url, reason: 'robots.txt could not be read; the host is not fetched' };
      const { robots } = answer;
      if (!robots.allows(u.pathname + u.search)) return { kind: 'disallowed', url, reason: 'robots.txt disallows this address' };
      const gap = Math.max(MIN_GAP_MS, (robots.crawlDelaySec ?? 0) * 1000);
      const res = await raw(url, gap);
      if (!res) return { kind: 'failed', url, reason: 'no answer' };
      const refused = refusalReason(res);
      if (refused) { refusedHosts.set(u.host, refused); return { kind: 'refused', url, reason: refused }; }
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.location;
        if (!loc) return { kind: 'failed', url, reason: `redirect ${res.status} with no address` };
        url = new URL(loc, url).href;
        continue;
      }
      if (res.status !== 200) return { kind: 'failed', url, reason: `the site answered ${res.status}` };
      if (res.body.length > MAX_BYTES) return { kind: 'failed', url, reason: `larger than ${MAX_BYTES} bytes` };
      const contentType = (res.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      return { kind: 'ok', url, status: res.status, contentType, body: res.body };
    }
    return { kind: 'failed', url, reason: `more than ${MAX_REDIRECTS} redirects` };
  }

  /** The sitemaps robots.txt names for an origin, if it was read. */
  async function sitemapsOf(origin: string): Promise<string[]> {
    const r = await robotsFor(origin);
    return 'robots' in r ? r.robots.sitemaps : [];
  }

  return { get, sitemapsOf, log, refusedHosts };
}

export type Fetcher = ReturnType<typeof createFetcher>;

/** The real HTTP layer: Node's fetch, no redirects followed, no cookies, a time limit. */
export function nodeHttpGet(timeoutMs = 30_000): HttpGet {
  return async (url, headers) => {
    const res = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    const length = Number(res.headers.get('content-length'));
    if (Number.isFinite(length) && length > MAX_BYTES) {
      await res.body?.cancel();
      return { status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.alloc(MAX_BYTES + 1) };
    }
    return { status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) };
  };
}
