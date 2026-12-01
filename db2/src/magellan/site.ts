// Which site an address belongs to. Plain code, no model, no site names.

// Two-label public suffixes common among bank sites in the US and nearby. A host under one of them
// keeps three labels as its registrable domain (bank.co.uk), else two (bank.com). US state names
// (tx.us, ca.us) are matched by pattern.
const TWO_LABEL_SUFFIXES = new Set(['co.uk', 'org.uk', 'ac.uk', 'com.au', 'net.au', 'org.au', 'co.nz',
  'com.br', 'net.br', 'com.mx', 'com.pr', 'co.us', 'k12.us']);
const STATE_US = /^[a-z]{2}\.us$/;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** A host in one form: lower case, no trailing dot, no leading "www.". */
const cleanHost = (host: string) => host.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');

/** A host without a leading "www." or a trailing dot, so the home page and its own subdomains
 * count as one site. */
export function siteOf(url: string): string {
  try { return cleanHost(new URL(url).hostname); } catch { return url; }
}

/** The registrable domain of a host or address (bank.com for online.bank.com). An IP address is
 * its own domain. */
export function registrableDomain(hostOrUrl: string): string {
  const host = /^[a-z]+:\/\//i.test(hostOrUrl) ? siteOf(hostOrUrl) : cleanHost(hostOrUrl);
  if (IPV4.test(host) || host.includes(':') || host.startsWith('[')) return host;
  const labels = host.split('.').filter(Boolean);
  const lastTwo = labels.slice(-2).join('.');
  const keep = TWO_LABEL_SUFFIXES.has(lastTwo) || STATE_US.test(lastTwo) ? 3 : 2;
  return labels.slice(-keep).join('.');
}

/** The same site: equal, or a subdomain of the site (no "www." or trailing dot on either). */
export function onSite(url: string, site: string): boolean {
  const h = siteOf(url), s = cleanHost(site);
  return h === s || h.endsWith(`.${s}`);
}
