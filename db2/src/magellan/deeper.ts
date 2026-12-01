// Magellan's deeper search, plain code, no model. When a search ends with no fee schedule
// stored, it looks further on the same site before giving up: more of the site maps (those named
// by robots.txt and /sitemap.xml, and the files a site map index lists), and a few same-site
// pages not yet opened, whose links (anchors, frames, data-href and onclick addresses) become
// candidates. It fetches through the session, so robots.txt, refusals, spacing, the User-Agent
// and the fetch budget all hold. It only finds links: the model still chooses and labels.

import type { FetchResult } from './fetcher.ts';
import type { Candidate } from './prompt.ts';

export const MAX_DEEP_SITEMAPS = 6;   // site map files read on top of the first search's
export const MAX_DEEP_PAGES = 3;      // same-site pages opened by plain code
export const MAX_DEEP_LINKS = 20;     // new links shown to the model
// Words that say a link may be a fee document. Generic, never site-specific. Whole words only
// (letters on neither side, so "fee_schedule" counts but "feedback" and "coffee" do not); a
// schedule counts only as a fee, service or charge schedule ("schedule an appointment" is noise).
const DOC_WORDS = /(?<![a-z])(fees?|disclosures?|deposit[\s_-]*products?|(service|charges?)[\s_-]*schedules?)(?![a-z])/i;
const OUT_OF_BUDGET = /^fetch budget/;
const FILE_LINK = /\.(pdf|docx?|xlsx?)(\?|$)/i;

type Cand = Candidate & { path: string[]; depth: number };

/** What the deeper search needs from Magellan's session. */
export interface DeepSession {
  cands: Map<number, Cand>;
  shown: Set<number>;
  fetched: Set<string>;
  isSameSite(url: string): boolean;
  stopped(): boolean;
  get(url: string): Promise<FetchResult>;
  readMoreSitemaps(upTo: number, sameSiteOnly: boolean): Promise<number>;
  followLinks(r: Extract<FetchResult, { kind: 'ok' }>, html: string, foundOn: string, path: string[], depth: number): string | null;
}

export interface DeeperResult { sitemaps: number; pages: number; found: Candidate[] }

const linkWords = (c: Candidate) => {
  let path = c.url;
  try { path = decodeURIComponent(new URL(c.url).pathname); } catch { /* keep the raw address */ }
  return `${c.text} ${path}`;
};

/** Searches further on the same site, and returns the same-site links that look like fee
 * documents and were never shown to the model. `sitemapsSoFar` is the first search's limit. */
export async function searchDeeper(s: DeepSession, sitemapsSoFar: number): Promise<DeeperResult> {
  const sitemaps = await s.readMoreSitemaps(sitemapsSoFar + MAX_DEEP_SITEMAPS, true);
  const pages = [...s.cands.values()]
    .filter((c) => s.isSameSite(c.url) && !FILE_LINK.test(c.url) && !s.fetched.has(c.url))
    .sort((a, b) => b.score - a.score || a.n - b.n)
    .slice(0, MAX_DEEP_PAGES);
  let opened = 0;
  for (const c of pages) {
    if (s.stopped()) break;
    const r = await s.get(c.url);
    if (r.kind === 'failed' && OUT_OF_BUDGET.test(r.reason)) break; // not opened: no fetches left
    opened++;
    if (r.kind !== 'ok' || !/html/.test(r.contentType)) continue;
    s.followLinks(r, r.body.toString('utf8'), 'a page the deeper search opened', c.path, c.depth + 1);
  }
  const found = [...s.cands.values()]
    .filter((c) => !s.shown.has(c.n) && s.isSameSite(c.url) && DOC_WORDS.test(linkWords(c)))
    .sort((a, b) => b.score - a.score || a.n - b.n)
    .slice(0, MAX_DEEP_LINKS);
  found.forEach((c) => s.shown.add(c.n));
  return { sitemaps, pages: opened, found };
}
