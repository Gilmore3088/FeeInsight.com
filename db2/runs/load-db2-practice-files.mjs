// One-time loader for the DB2 three-model agreement test (draft PR #3110), run on James's Mac.
// node load-db2-practice-files.mjs <folder>   (the folder holds practice-key-rebuild.json and current-texts.json)
// 1. Checks both files are the exact copies James sent on 2026-12-15 (sha256 of the file bytes).
// 2. Asks for DB2's secret key without showing it (Supabase, project feeinsight-db2, Project
//    Settings > API Keys). The key is never printed or written to disk.
// 3. Loads both files into DB2's practice_run_files table, where the test reads them, reads them back
//    and checks the canonical hash that runs/fetch-practice-files.ts checks before any spend.
// 4. Saves the same key as the GitHub Actions secret DB2_SERVICE_KEY with the gh command, if present.
// --dry-run does step 1 only.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import readline from 'node:readline';

const DB2_URL = 'https://vayaniqpcajefequqlok.supabase.co';
const REPO = 'Gilmore3088/FeeInsight.com';
const FILES = [
  { file: 'practice-key-rebuild.json', name: 'practice-key.json',
    fileSha: 'b7a13f2ddb0206b436fbd5a58acd54648b0641f0bd69572c6541143aae47ed3e',
    canonSha: '8ac2b4767ee3a0ea240bdf12c15a8a497922a365525e03764e86590f6aa098cd' },
  { file: 'current-texts.json', name: 'current-texts.json',
    fileSha: 'ef7792217c5ab0d6af4c4eb098816f323d28fb139d95627c64fa676f93a472cd',
    canonSha: 'f33677ad0f1e0b13284d90bc17d2df277d91d9719154b89afdbc1ea130b7ed24' },
];

/** Same as canonical() in runs/fetch-practice-files.ts: JSON with every object's keys sorted. */
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
const sha = (s) => createHash('sha256').update(s).digest('hex');

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    process.stdout.write(question);
    rl._writeToOutput = () => {};
    rl.question('', (a) => { rl.close(); process.stdout.write('\n'); resolve(a.trim()); });
  });
}

const dir = process.argv[2];
if (!dir) { console.error('usage: node load-db2-practice-files.mjs <folder> [--dry-run]'); process.exit(2); }

const loaded = [];
for (const f of FILES) {
  const bytes = readFileSync(join(dir, f.file));
  if (sha(bytes) !== f.fileSha) { console.error(`${f.file} is not the copy sent on Dec 15 (hash differs). Nothing loaded.`); process.exit(1); }
  const body = JSON.parse(bytes.toString('utf8'));
  if (sha(canonical(body)) !== f.canonSha) { console.error(`${f.file}: canonical hash differs. Nothing loaded.`); process.exit(1); }
  loaded.push({ ...f, body });
  console.log(`${f.file}: the right copy`);
}
if (process.argv.includes('--dry-run')) process.exit(0);

const key = await askHidden('Paste DB2\'s secret key (it will not show), then press Return: ');
if (!key) { console.error('No key given. Nothing loaded.'); process.exit(1); }
const auth = key.startsWith('sb_') ? {} : { Authorization: `Bearer ${key}` };

for (const f of loaded) {
  const res = await fetch(`${DB2_URL}/rest/v1/practice_run_files`, {
    method: 'POST',
    headers: { apikey: key, ...auth, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ name: f.name, body: f.body, sha256: f.canonSha }),
  });
  if (!res.ok) { console.error(`${f.name}: DB2 answered ${res.status} ${(await res.text()).slice(0, 200)}`); process.exit(1); }
  const back = await fetch(`${DB2_URL}/rest/v1/practice_run_files?name=eq.${encodeURIComponent(f.name)}&select=body,sha256`, {
    headers: { apikey: key, ...auth, Accept: 'application/vnd.pgrst.object+json' },
  });
  if (!back.ok) { console.error(`${f.name}: reading back, DB2 answered ${back.status}`); process.exit(1); }
  const row = await back.json();
  if (sha(canonical(row.body)) !== f.canonSha || row.sha256 !== f.canonSha) { console.error(`${f.name}: the copy in DB2 does not match. Stopped.`); process.exit(1); }
  console.log(`${f.name}: loaded into DB2 and checked`);
}

const gh = spawnSync('gh', ['secret', 'set', 'DB2_SERVICE_KEY', '--repo', REPO], { input: key, encoding: 'utf8' });
if (gh.error || gh.status !== 0) {
  console.log(`Files are in. The GitHub secret was not saved (${gh.error ? 'gh is not installed' : (gh.stderr || '').trim().slice(0, 200)}).`);
  console.log(`Save it yourself: gh secret set DB2_SERVICE_KEY --repo ${REPO}`);
} else {
  console.log('GitHub secret DB2_SERVICE_KEY saved. All done.');
}
