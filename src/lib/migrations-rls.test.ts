// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Every public table a migration creates must end with RLS on, so a table added without it
// cannot be read or written through the public Data API if Supabase grants it to anon.
// The app connects as postgres (BYPASSRLS), so RLS with no policies costs it nothing.
// Replays the migrations in order: CREATE TABLE, RENAME, DROP and ENABLE ROW LEVEL SECURITY,
// including the DO-block loops that enable RLS over a literal list of table names.

const dir = path.join(process.cwd(), "supabase/migrations");
const NAME = String.raw`(?:public\.)?"?([a-z_][a-z0-9_]*)"?`;

function stripComments(sql: string) {
  return sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[^\n]*/g, "");
}

function replay() {
  const live = new Map<string, string>(); // table -> file that created it
  const rls = new Set<string>();
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = stripComments(readFileSync(path.join(dir, file), "utf8")).toLowerCase();
    const events: Array<[number, () => void]> = [];
    for (const m of sql.matchAll(new RegExp(String.raw`create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?${NAME}(?!\s+partition\s+of)`, "g"))) {
      const t = m[1];
      if (/\bpartition\s+of\b/.test(sql.slice(m.index, m.index + 300).split(";")[0])) continue;
      events.push([m.index, () => { if (!live.has(t)) live.set(t, file); }]);
    }
    for (const m of sql.matchAll(new RegExp(String.raw`alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${NAME}\s+rename\s+to\s+${NAME}`, "g"))) {
      const [, from, to] = m;
      events.push([m.index, () => {
        if (live.has(from)) { live.set(to, live.get(from)!); live.delete(from); }
        if (rls.has(from)) { rls.add(to); rls.delete(from); }
      }]);
    }
    for (const m of sql.matchAll(new RegExp(String.raw`drop\s+table\s+(?:if\s+exists\s+)?([^;]+);`, "g"))) {
      const names = m[1].replace(/\b(cascade|restrict)\b/g, "").split(",").map((n) => n.trim().replace(/^public\./, "").replace(/"/g, ""));
      events.push([m.index, () => names.forEach((n) => { live.delete(n); rls.delete(n); })]);
    }
    for (const m of sql.matchAll(new RegExp(String.raw`alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${NAME}\s+enable\s+row\s+level\s+security`, "g"))) {
      const t = m[1];
      events.push([m.index, () => rls.add(t)]);
    }
    // DO blocks: format('alter table ... %i enable row level security', t) over literal name lists.
    for (const block of sql.matchAll(/do\s+\$(\w*)\$([\s\S]*?)\$\1\$/g)) {
      if (!/enable\s+row\s+level\s+security/.test(block[2])) continue;
      const at = block.index ?? 0;
      for (const list of block[2].matchAll(/(?:array\s*\[|in\s*\()([^\])]*)[\])]/g)) {
        const names = [...list[1].matchAll(/'([a-z_][a-z0-9_]*)'/g)].map((n) => n[1]);
        events.push([at, () => names.forEach((n) => rls.add(n))]);
      }
    }
    events.sort((a, b) => a[0] - b[0]).forEach(([, apply]) => apply());
  }
  return { live, rls };
}

describe("migrations leave RLS on every public table", () => {
  it("has no live table without ENABLE ROW LEVEL SECURITY", () => {
    const { live, rls } = replay();
    const missing = [...live].filter(([t]) => !rls.has(t)).map(([t, f]) => `${t} (created in ${f})`);
    expect(missing).toEqual([]);
  });
});
