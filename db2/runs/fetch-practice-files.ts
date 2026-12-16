// For the three-model agreement test only (draft PR #3110); deleted with it before any merge.
// Reads the practice key and stored texts from DB2's practice_run_files table over the REST API and
// writes key.json and texts.json into the folder given. Refuses a file whose canonical hash does
// not match the one stored with it, so no money is spent on a changed or partial copy.
// node runs/fetch-practice-files.ts <folder>   (needs DB2_URL and DB2_SERVICE_KEY; the table is not public)

import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** JSON with every object's keys sorted, so the hash does not depend on how the database orders keys. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}
export const canonicalSha = (v: unknown) => createHash('sha256').update(canonical(v)).digest('hex');

const FILES = [['practice-key.json', 'key.json'], ['current-texts.json', 'texts.json']] as const;

async function main(dir: string) {
  const url = process.env.DB2_URL, key = process.env.DB2_SERVICE_KEY;
  if (!url || !key) throw new Error('DB2_URL and DB2_SERVICE_KEY must be set');
  // A new-style secret key (sb_secret_...) goes in apikey only; an older service_role JWT also as a bearer.
  const auth: Record<string, string> = key.startsWith('sb_') ? {} : { Authorization: `Bearer ${key}` };
  for (const [name, out] of FILES) {
    const res = await fetch(`${url}/rest/v1/practice_run_files?name=eq.${encodeURIComponent(name)}&select=body,sha256`, {
      headers: { apikey: key, ...auth, Accept: 'application/vnd.pgrst.object+json' },
    });
    if (!res.ok) throw new Error(`${name}: DB2 answered ${res.status}`);
    const row = (await res.json()) as { body: unknown; sha256: string };
    const sha = canonicalSha(row.body);
    if (sha !== row.sha256) throw new Error(`${name}: hash ${sha} does not match the stored ${row.sha256}`);
    writeFileSync(join(dir, out), JSON.stringify(row.body));
    console.log(`${name}: hash matches (${sha.slice(0, 12)}), written to ${out}`);
  }
}

if (process.argv[1]?.endsWith('fetch-practice-files.ts')) {
  const dir = process.argv[2];
  if (!dir) { console.error('usage: node runs/fetch-practice-files.ts <folder>'); process.exit(2); }
  await main(dir);
}
