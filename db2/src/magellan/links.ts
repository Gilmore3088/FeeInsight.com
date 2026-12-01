// Magellan's page tools, all plain code: pull the links out of a page, read a site map, rank
// links by generic fee words, and label a fetched file's format (docs/sources.md).
// No bank names, web addresses or one-off fixes belong here.

import { decodeEntities, htmlToVisibleText, sniffKind, type Format } from '../rosetta/convert.ts';

export interface Link { url: string; text: string }

// Generic words, weighted. Never bank-specific.
const FEE_WORDS: [RegExp, number][] = [
  [/fee[\s_-]*schedule|schedule[\s_-]*of[\s_-]*(fees|charges)/i, 10],
  [/truth[\s_-]*in[\s_-]*savings|\btis\b/i, 6],
  [/service[\s_-]*(fees|charges)|fees?[\s_-]*(and|&)[\s_-]*charges/i, 6],
  [/\bfees?\b/i, 5],
  [/overdraft|\bnsf\b|insufficient/i, 4],
  [/disclosures?/i, 4],
  [/deposit[\s_-]*products?/i, 5],
  [/account[\s_-]*agreement|deposit[\s_-]*agreement|terms[\s_-]*and[\s_-]*conditions/i, 3],
  [/\bcra\b|community[\s_-]*reinvestment|public[\s_-]*file/i, 3],
  [/\bschedules?\b/i, 2],
  [/\brates?\b|pricing/i, 2],
  [/checking|savings|compare[\s_-]*accounts|faq/i, 2],
  [/forms|documents|resources|library/i, 2],
];
const OUT_OF_SCOPE = /mortgage|home[\s_-]*loan|heloc|auto[\s_-]*loan|\bloans?\b|trust[\s_-]*services|wealth|\binvest|insurance/i; // "reinvestment" (CRA) is not investing
// Pages a public reader never needs: signing in, applying, or sending something.
const SKIP = /log[\s_-]*in|sign[\s_-]*in|sign[\s_-]*on|logon|log[\s_-]*on|login|signin|register|enroll|apply|open[\s_-]*an?[\s_-]*account|contact[\s_-]*us|careers|\.(jpg|jpeg|gif|svg|css|js|zip|mp4|mp3)(\?|$)/i;

/** Every link on a page: anchors, plus frames and embeds (a viewer often holds the file). */
export function extractLinks(html: string, base: string): Link[] {
  const out = new Map<string, Link>();
  const add = (href: string, text: string) => {
    const h = decodeEntities(href.trim());
    if (!h || /^(#|mailto:|tel:|javascript:|data:)/i.test(h)) return;
    let url: URL;
    try { url = new URL(h, base); } catch { return; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
    url.hash = '';
    const clean = htmlToVisibleText(text).replace(/\s+/g, ' ').trim().slice(0, 120);
    const prior = out.get(url.href);
    if (!prior || prior.text.length < clean.length) out.set(url.href, { url: url.href, text: clean });
  };
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const href = /\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[1]);
    const title = /\b(?:title|aria-label)\s*=\s*("([^"]*)"|'([^']*)')/i.exec(m[1]);
    if (href) add(href[2] ?? href[3] ?? href[4] ?? '', m[2].replace(/<[^>]*>/g, ' ').trim() || (title?.[2] ?? title?.[3] ?? ''));
  }
  for (const m of html.matchAll(/<(?:iframe|embed|object)\b[^>]*\b(?:src|data)\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
    add(m[2] ?? m[3] ?? '', 'embedded document');
  }
  for (const l of scriptedLinks(html)) add(l.url, l.text);
  return [...out.values()];
}

const SCRIPTED_TEXT_CHARS = 500;
// A quoted address inside an onclick: a full or rooted address, or a file name with a page or
// document extension.
const QUOTED_ADDRESS = /(['"])((?:https?:\/\/|\.{0,2}\/)[^'"\s]+|[^'"\s()]+\.(?:pdf|docx?|html?|aspx?|php)(?:\?[^'"\s]*)?)\1/i;

/** Links a page holds in a `data-href` attribute or an `onclick` handler (a button that opens a
 * file), with the element's text. Addresses are read as text; nothing on the page is run. */
function scriptedLinks(html: string): Link[] {
  const out: Link[] = [];
  for (const m of html.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)) {
    const tag = m[2];
    if (!/(?:data-href|onclick)\s*=/i.test(tag)) continue;
    const dataHref = attr(tag, 'data-href');
    const onclick = decodeEntities(attr(tag, 'onclick'));
    const url = dataHref || QUOTED_ADDRESS.exec(onclick)?.[2] || '';
    if (!url) continue;
    const after = m.index! + m[0].length;
    const rest = html.slice(after, after + SCRIPTED_TEXT_CHARS);
    const close = rest.search(new RegExp(`</${m[1]}\\s*>`, 'i'));
    const inner = close >= 0 ? rest.slice(0, close).replace(/<[^>]*>/g, ' ').trim() : '';
    out.push({ url, text: inner || attr(tag, 'title') || attr(tag, 'aria-label') });
  }
  return out;
}

/** The addresses in a site map or site map index. */
export function sitemapUrls(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => decodeEntities(m[1]));
}

/** How strongly a link points at a fee source. Zero means not a candidate. */
export function feeScore(link: Link): number {
  const hay = `${link.text} ${safePath(link.url)}`;
  if (SKIP.test(hay)) return 0;
  let score = FEE_WORDS.reduce((s, [re, w]) => s + (re.test(hay) ? w : 0), 0);
  if (!score) return 0;
  if (/\.pdf(\?|$)/i.test(link.url)) score += 1;
  if (OUT_OF_SCOPE.test(hay)) score -= 4;
  return Math.max(0, score);
}

function safePath(url: string): string {
  let path: string;
  try { path = new URL(url).pathname; } catch { path = url; }
  try { return decodeURIComponent(path); } catch { return path; }
}

/** A site map holds pages, not more site maps, unless its addresses end in .xml. */
export const isSitemapIndex = (urls: string[]) => urls.length > 0 && urls.every((u) => /\.xml(\.gz)?(\?|$)/i.test(u));

/** The format label for a fetched file, from its first bytes, its type and (for a page) its shape. */
export function formatOf(body: Buffer, contentType: string): Format {
  const kind = sniffKind(body);
  if (kind === 'pdf') return /\/Font\b/.test(body.toString('latin1')) ? 'text_pdf' : 'image_pdf';
  if (kind === 'image') return 'image';
  if (kind === 'office') return 'office_file';
  if (kind === 'html' || /html/.test(contentType)) {
    const html = body.toString('utf8');
    const visible = htmlToVisibleText(html).replace(/\s+/g, ' ').trim().length;
    const scripts = (html.match(/<script\b/gi) ?? []).length;
    if (/<(iframe|embed|object)\b[^>]*\.pdf/i.test(html) && visible < 2000) return 'embedded_viewer';
    if (visible < 500 && scripts > 0) return 'js_page';
    if (/role\s*=\s*["']tab(panel)?["']|<details\b|accordion/i.test(html)) return 'tabbed_page';
    return 'web_page';
  }
  return 'other';
}

export const EXTENSION: Record<Format, string> = {
  text_pdf: 'pdf', image_pdf: 'pdf', shapes_pdf: 'pdf', web_page: 'html', js_page: 'html', tabbed_page: 'html',
  embedded_viewer: 'html', image: 'img', office_file: 'office', other: 'bin',
};

const DIRECTIVE = { noindex: /\b(noindex|none)\b/i, nofollow: /\b(nofollow|none)\b/i };
const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? m[2] ?? m[3] ?? m[4] ?? '' : '';
};

/** Why a fetched page asks not to be kept (noindex) or not to have its links followed (nofollow),
 * in an X-Robots-Tag header or a robots meta tag, for every crawler or for ours by name; or null. */
export function robotsDirective(which: 'noindex' | 'nofollow', headers: Record<string, string>, body: Buffer,
  productToken: string, isHtml: boolean): string | null {
  const token = productToken.toLowerCase();
  const re = DIRECTIVE[which];
  for (const part of (headers['x-robots-tag'] ?? '').split(',')) {
    const m = /^\s*([a-z0-9_-]+)\s*:\s*(.+)$/i.exec(part);
    const forUs = !m || m[1].toLowerCase() === token;
    if (forUs && re.test(m ? m[2] : part)) return `the X-Robots-Tag header says ${which}`;
  }
  if (!isHtml) return null;
  for (const tag of body.toString('utf8').match(/<meta\b[^>]*>/gi) ?? []) {
    const name = attr(tag, 'name').toLowerCase();
    if ((name === 'robots' || name === token) && re.test(attr(tag, 'content'))) return `the page's robots meta tag says ${which}`;
  }
  return null;
}

export const noindexReason = (headers: Record<string, string>, body: Buffer, productToken: string, isHtml: boolean) =>
  robotsDirective('noindex', headers, body, productToken, isHtml);

/** A short look at a page for the model: its title and the lines that mention fees. */
export function pageGlimpse(html: string, limit = 1500): string {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const lines = htmlToVisibleText(html).split('\n').map((l) => l.trim()).filter(Boolean);
  const feeLines = lines.filter((l) => /\$\s?\d|\bfees?\b|overdraft|charge/i.test(l));
  const body = (feeLines.length ? feeLines : lines).join('\n');
  return `${title ? `title: ${decodeEntities(title).replace(/\s+/g, ' ').trim()}\n` : ''}${body}`.slice(0, limit);
}
