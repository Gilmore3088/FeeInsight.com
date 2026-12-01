// Which site an address belongs to. Plain code, no model, no site names.

// Two-label public suffixes common among US and English-speaking bank sites. A host under one of
// them keeps three labels as its registrable domain (bank.co.uk), else two (bank.com).
const TWO_LABEL_SUFFIXES = new Set(['co.uk', 'org.uk', 'ac.uk', 'com.au', 'net.au', 'org.au', 'co.nz',
  'com.mx', 'com.pr', 'co.us', 'k12.us']);

/** A host without a leading "www.", so the home page and its own subdomains count as one site. */
export function siteOf(url: string): string {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return url; }
}

/** The registrable domain of a host or address (bank.com for online.bank.com). */
export function registrableDomain(hostOrUrl: string): string {
  const host = /^[a-z]+:\/\//i.test(hostOrUrl) ? siteOf(hostOrUrl) : hostOrUrl.toLowerCase().replace(/^www\./, '');
  const labels = host.split('.').filter(Boolean);
  const keep = TWO_LABEL_SUFFIXES.has(labels.slice(-2).join('.')) ? 3 : 2;
  return labels.slice(-keep).join('.');
}

/** The same site: equal, or one a subdomain of the other's site (no "www." on either). */
export function onSite(url: string, site: string): boolean {
  const h = siteOf(url);
  return h === site || h.endsWith(`.${site}`);
}
