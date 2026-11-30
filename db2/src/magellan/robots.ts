// robots.txt, read the standard way (RFC 9309): the groups naming our product token, else the
// "*" group; the longest matching rule wins and a tie goes to Allow. Plain code, no model.

export interface Robots {
  allows(path: string): boolean;
  crawlDelaySec: number | null;
  sitemaps: string[];
}

interface Rule { allow: boolean; pattern: string }
interface Group { agents: string[]; rules: Rule[]; crawlDelaySec: number | null }

export const ALLOW_ALL: Robots = { allows: () => true, crawlDelaySec: null, sitemaps: [] };

function toRegex(pattern: string): RegExp {
  const anchored = pattern.endsWith('$');
  const body = (anchored ? pattern.slice(0, -1) : pattern)
    .split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${body}${anchored ? '$' : ''}`);
}

/** Percent-escapes are compared decoded, so "/a%20b" and "/a b" are the same path. */
function decodePath(p: string): string {
  try { return decodeURIComponent(p); } catch { return p; }
}

function parseGroups(text: string): { groups: Group[]; sitemaps: string[] } {
  const groups: Group[] = [];
  const sitemaps: string[] = [];
  let current: Group | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(raw.replace(/#.*/, '').trim());
    if (!m) continue;
    const key = m[1].toLowerCase(), value = m[2].trim();
    if (key === 'sitemap') { if (value) sitemaps.push(value); continue; }
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) { current = { agents: [], rules: [], crawlDelaySec: null }; groups.push(current); }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === 'allow' || key === 'disallow') {
      if (value) current.rules.push({ allow: key === 'allow', pattern: decodePath(value) });
    } else if (key === 'crawl-delay') {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) current.crawlDelaySec = n;
    }
  }
  return { groups, sitemaps };
}

export function parseRobots(text: string, productToken: string): Robots {
  const { groups, sitemaps } = parseGroups(text);
  const token = productToken.toLowerCase();
  // A group is ours when it names our product token exactly (any case; a "/version" is ignored).
  const ours = groups.filter((g) => g.agents.some((a) => a.split('/')[0].trim() === token));
  const chosen = ours.length ? ours : groups.filter((g) => g.agents.includes('*'));
  const rules = chosen.flatMap((g) => g.rules).map((r) => ({ ...r, re: toRegex(r.pattern) }));
  const delays = chosen.map((g) => g.crawlDelaySec).filter((d): d is number => d != null);
  return {
    allows(path: string) {
      if (path === '/robots.txt') return true;
      const p = decodePath(path);
      let best: { allow: boolean; len: number } | null = null;
      for (const r of rules) {
        if (!r.re.test(p)) continue;
        const len = r.pattern.length;
        if (!best || len > best.len || (len === best.len && r.allow)) best = { allow: r.allow, len };
      }
      return best ? best.allow : true;
    },
    crawlDelaySec: delays.length ? Math.max(...delays) : null,
    sitemaps,
  };
}
