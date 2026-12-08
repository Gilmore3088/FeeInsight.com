// Magellan's fetcher: plain code, no model. Every request it makes is a GET of a public address,
// with an honest User-Agent, no cookies, no forms and no sign-in. Before any page of a host it
// reads that host's robots.txt and obeys it. Requests to one host are spaced out. A site that
// says no (401, 403 or a bot challenge on a page) is a refusal: the host is never asked again in this
// run. A host that is down or busy (5xx, 429 "too many requests", no answer) is left alone for the
// rest of the run and tried again next run: 429 asks us to come back later, it does not say no.
// Every request is logged, so nothing is dropped silently.

import { ALLOW_ALL, parseRobots, type Robots } from './robots.ts';

export interface HttpResponse { status: number; headers: Record<string, string>; body: Buffer; tooLarge?: boolean }
/** One GET, no redirects followed. Tests pass a fake; the CLI passes `nodeHttpGet`. */
export type HttpGet = (url: string, headers: Record<string, string>) => Promise<HttpResponse>;

export type FetchResult =
  | { kind: 'ok'; url: string; status: number; contentType: string; headers: Record<string, string>; body: Buffer }
  | { kind: 'refused'; url: string; host: string; reason: string } // the site said no to automated visitors
  | { kind: 'busy'; url: string; host: string; reason: string }    // down or busy; left alone for this run
  | { kind: 'disallowed'; url: string; reason: string }            // robots.txt says not to fetch this address
  | { kind: 'gone'; url: string; reason: string }                  // 404 or 410
  | { kind: 'failed'; url: string; reason: string };               // anything else

export interface FetchLogEntry { time: string; url: string; status: number | null; outcome: string }

type RobotsAnswer = { robots: Robots } | { refused: string } | { unreachable: string };

export const PRODUCT_TOKEN = 'FeeInsightDB2-Magellan';
export const MIN_GAP_MS = 2000;          // at least this long between two requests to one host
export const MAX_CRAWL_DELAY_SEC = 60;   // a longer robots Crawl-delay is a refusal in practice
export const MAX_REDIRECTS = 5;
export const MAX_BYTES = 25 * 1024 * 1024;
const REFUSAL_STATUSES = new Set([401, 403]);
// Generic signs of a bot check. Never site-specific. Strong ones are a refusal on any short page;
// weak ones only on a page that did not answer 200, since an ordinary page may use the words.
const STRONG_CHALLENGE = /captcha|are you a (human|robot)|verify (that )?you are (a )?human|enable javascript and cookies to continue/i;
const WEAK_CHALLENGE = /access denied|request unsuccessful|bot detection|unusual traffic/i;
const SHORT_PAGE = 20_000;

export function userAgent(contact: string): string {
  if (!contact.trim()) throw new Error('the User-Agent needs a contact (an email or web address for the operator)');
  return `${PRODUCT_TOKEN}/1.0 (fee schedule research; public pages only; obeys robots.txt; contact ${contact.trim()})`;
}

/** Why a response is a refusal, or null when it is not one. */
export function refusalReason(res: HttpResponse): string | null {
  if (REFUSAL_STATUSES.has(res.status)) return `the site answered ${res.status}`;
  if (res.headers['cf-mitigated'] || res.headers['x-amzn-waf-action']) return 'the site answered with a bot challenge';
  if (!/html/i.test(res.headers['content-type'] ?? '') || res.body.length >= SHORT_PAGE) return null;
  const text = res.body.toString('latin1');
  if (STRONG_CHALLENGE.test(text) || (res.status !== 200 && WEAK_CHALLENGE.test(text))) return 'the site answered with a bot check page';
  return null;
}

const busyStatus = (status: number) => status >= 500 || status === 429;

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
  const busyHosts = new Map<string, string>();
  const log: FetchLogEntry[] = [];
  const headers = { 'user-agent': opts.userAgent, accept: '*/*' };
  const stamp = () => new Date(opts.now()).toISOString();

  /** Waits for this host's turn. Turns are handed out in order, so parallel callers queue up. */
  async function turn(host: string, gapMs: number): Promise<number> {
    const at = Math.max(opts.now(), nextSlot.get(host) ?? 0);
    nextSlot.set(host, at + gapMs);
    const wait = at - opts.now();
    if (wait > 0) await opts.sleep(wait);
    return at;
  }

  async function raw(url: string, gapMs: number): Promise<{ res: HttpResponse | null; at: number; error?: string }> {
    const at = await turn(new URL(url).host, gapMs);
    try {
      const res = await opts.http(url, headers);
      log.push({ time: stamp(), url, status: res.status, outcome: res.tooLarge ? 'answered; too large, not kept' : 'answered' });
      return { res, at };
    } catch (err) {
      const error = (err as Error).message;
      log.push({ time: stamp(), url, status: null, outcome: `no answer: ${error}` });
      return { res: null, at, error };
    }
  }

  /** robots.txt for one origin, read once per run. Redirects are followed and the file they end
   * at is used. Each hop's host is checked against hosts already refused or busy in this run, and
   * a refusal or outage on a hop is recorded under that hop's host too. A chain that ends in a 4xx
   * (other than a refusal) means there is no file: no rules (RFC 9309). No answer, a 5xx, or a
   * chain that ends nowhere means the host is unreachable and nothing on it is fetched this run. */
  function robotsFor(origin: string): Promise<RobotsAnswer> {
    let p = robotsByOrigin.get(origin);
    if (!p) { p = readRobots(origin); robotsByOrigin.set(origin, p); }
    return p;
  }

  async function readRobots(origin: string): Promise<RobotsAnswer> {
    let url = `${origin}/robots.txt`;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const host = new URL(url).host;
      const before = refusedHosts.get(host);
      // A hop to a host that refused earlier: its page refusal is not a robots.txt answer, so it is
      // not worded as one (a "robots.txt at X: the site answered 403" would read as no refusal).
      if (before) return { refused: `${before.startsWith('robots.txt at ') ? before : `redirects to ${host}, which refused: ${before}`} (earlier in this run)` };
      const busy = busyHosts.get(host);
      if (busy) return { unreachable: `robots.txt at ${host}: ${busy} (earlier in this run)` };
      const { res, at, error } = await raw(url, MIN_GAP_MS);
      if (!res) { busyHosts.set(host, `no answer (${error})`); return { unreachable: `robots.txt at ${host}: no answer (${error})` }; }
      // A 401 or 403 on robots.txt is an error fetching the file, so no rules apply (RFC 9309);
      // the page itself then answers for the host. A bot challenge still refuses.
      // The status alone does not refuse there; a challenge header or a captcha page still does.
      const refused = res.status === 401 || res.status === 403 ? refusalReason({ ...res, status: 200 }) : refusalReason(res);
      if (refused) { refusedHosts.set(host, `robots.txt at ${host}: ${refused}`); return { refused: `robots.txt at ${host}: ${refused}` }; }
      if (busyStatus(res.status)) {
        busyHosts.set(host, `the site answered ${res.status}`);
        return { unreachable: `robots.txt at ${host}: the site answered ${res.status}` };
      }
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.location;
        if (!loc) return { unreachable: `robots.txt: redirect ${res.status} with no address` };
        try { url = new URL(loc, url).href; } catch { return { unreachable: 'robots.txt: redirect to a bad address' }; }
        continue;
      }
      if (res.status === 200 && !res.tooLarge) {
        const robots = parseRobots(res.body.toString('utf8'), PRODUCT_TOKEN);
        const delay = robots.crawlDelaySec ?? 0;
        if (delay > MAX_CRAWL_DELAY_SEC) return { refused: `robots.txt asks for ${delay} s between requests` };
        // The Crawl-delay counts from the robots.txt request, so the first page waits for it too.
        const pageHost = new URL(origin).host;
        nextSlot.set(pageHost, Math.max(nextSlot.get(pageHost) ?? 0, at + delay * 1000));
        return { robots };
      }
      if (res.status >= 400 && res.status < 500) return { robots: ALLOW_ALL };
      return { unreachable: `robots.txt: the site answered ${res.status}${res.tooLarge ? ', too large' : ''}` };
    }
    return { unreachable: `robots.txt: more than ${MAX_REDIRECTS} redirects` };
  }

  async function get(start: string): Promise<FetchResult> {
    let url = start;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let u: URL;
      try { u = new URL(url); } catch { return { kind: 'failed', url, reason: 'not a web address' }; }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return { kind: 'failed', url, reason: 'not a web address' };
      if (u.username || u.password) return { kind: 'failed', url, reason: 'the address carries a sign-in; not fetched' };
      const host = u.host;
      const before = refusedHosts.get(host);
      if (before) return { kind: 'refused', url, host, reason: `${before} (earlier in this run)` };
      const busy = busyHosts.get(host);
      if (busy) return { kind: 'busy', url, host, reason: `${busy} (earlier in this run)` };
      const answer = await robotsFor(u.origin);
      if ('refused' in answer) { refusedHosts.set(host, answer.refused); return { kind: 'refused', url, host, reason: answer.refused }; }
      if ('unreachable' in answer) { busyHosts.set(host, answer.unreachable); return { kind: 'busy', url, host, reason: answer.unreachable }; }
      if (!answer.robots.allows(u.pathname + u.search)) return { kind: 'disallowed', url, reason: 'robots.txt disallows this address' };
      const gap = Math.max(MIN_GAP_MS, (answer.robots.crawlDelaySec ?? 0) * 1000);
      const { res, error } = await raw(url, gap);
      if (!res) { busyHosts.set(host, `no answer (${error})`); return { kind: 'busy', url, host, reason: `no answer (${error})` }; }
      const refused = refusalReason(res);
      if (refused) { refusedHosts.set(host, refused); return { kind: 'refused', url, host, reason: refused }; }
      if (busyStatus(res.status)) { busyHosts.set(host, `the site answered ${res.status}`); return { kind: 'busy', url, host, reason: `the site answered ${res.status}` }; }
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.location;
        if (!loc) return { kind: 'failed', url, reason: `redirect ${res.status} with no address` };
        url = new URL(loc, url).href;
        continue;
      }
      if (res.status === 404 || res.status === 410) return { kind: 'gone', url, reason: `the site answered ${res.status}` };
      if (res.status !== 200) return { kind: 'failed', url, reason: `the site answered ${res.status}` };
      if (res.tooLarge || res.body.length > MAX_BYTES) return { kind: 'failed', url, reason: `larger than ${MAX_BYTES} bytes` };
      const contentType = (res.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      return { kind: 'ok', url, status: res.status, contentType, headers: res.headers, body: res.body };
    }
    return { kind: 'failed', url, reason: `more than ${MAX_REDIRECTS} redirects` };
  }

  /** The sitemaps robots.txt names for an origin, if it was read. */
  async function sitemapsOf(origin: string): Promise<string[]> {
    const r = await robotsFor(origin);
    return 'robots' in r ? r.robots.sitemaps : [];
  }

  return { get, sitemapsOf, log, refusedHosts, busyHosts };
}

export type Fetcher = ReturnType<typeof createFetcher>;

/** The real HTTP layer: Node's fetch, no redirects followed, no cookies, a time limit, and the
 * size limit enforced while reading, so a file with no length cannot fill memory. */
export function nodeHttpGet(timeoutMs = 30_000): HttpGet {
  return async (url, headers) => {
    const res = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    const out = { status: res.status, headers: Object.fromEntries(res.headers) };
    const chunks: Buffer[] = [];
    let size = 0;
    if (res.body) {
      for await (const chunk of res.body) {
        size += chunk.length;
        // Leaving the loop cancels the stream, so the rest is never downloaded.
        if (size > MAX_BYTES) return { ...out, body: Buffer.alloc(0), tooLarge: true };
        chunks.push(Buffer.from(chunk));
      }
    }
    return { ...out, body: Buffer.concat(chunks) };
  };
}
