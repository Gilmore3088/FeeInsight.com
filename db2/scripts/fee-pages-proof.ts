// Read-only proof for Knox's fee-page selection (src/knox/fee-pages.ts). No model call, no network.
//   node scripts/fee-pages-proof.ts --key <practice key.json> --texts <stored texts.json>
//     [--files <magellan-files.json from an Atlas run>]
// For each key line with a printed price, on the documents of its institution in each source set:
// is the line printed in the full text, is it still in the selected text, and is it in Knox's first
// message before and after the selection. Also counts characters before and after, and documents
// with no printed price (which Knox would no longer read).

import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { loadKey } from '../src/deming/key-file.ts';
import { convertSource, isReadable, type StandardSource, type Format } from '../src/rosetta/convert.ts';
import { storedTextSource } from '../src/rosetta/stored-text.ts';
import { excerpt } from '../src/knox/tools.ts';
import { selectFeePages, WINDOWS, type Windows } from '../src/knox/fee-pages.ts';
import { locate, shown, squashed, type Squashed } from '../src/deming-audit/text.ts';

const { values } = parseArgs({ options: {
  key: { type: 'string' }, windows: { type: 'string' }, texts: { type: 'string' }, files: { type: 'string' }, list: { type: 'boolean' },
} });
if (!values.key || !values.texts) { console.error('usage: --key <key.json> --texts <texts.json> [--files <magellan-files.json>]'); process.exit(2); }
const key = loadKey(values.key);
// --windows before,after,shortChars (default: the settings in fee-pages.ts)
const [b, a, sc] = (values.windows ?? '').split(',').map(Number);
const w: Windows = values.windows ? { before: b, after: a, shortChars: sc } : WINDOWS;
console.log(`windows: ${w.before} lines before, ${w.after} after, documents under ${w.shortChars} characters shown whole`);
const priced = key.lines.filter((l) => l.priceKind !== 'varies' && l.quote.trim());

interface Doc { institutionId: number; source: StandardSource }
interface Views { full: Squashed[]; selected: Squashed[]; before: Squashed[]; after: Squashed[] }

const pageTexts = (s: StandardSource) => s.pages.filter(isReadable).map((p) => p.text);
const chars = (ts: string[]) => ts.reduce((n, t) => n + t.length, 0);

function measure(name: string, docs: Doc[]): void {
  const byInst = new Map<number, Views[]>();
  const c = { full: 0, selected: 0, before: 0, after: 0, docs: docs.length, noPrice: 0, short: 0, linesIn: 0, linesKept: 0 };
  for (const d of docs) {
    const sel = selectFeePages(d.source, w);
    const full = pageTexts(d.source);
    const selected = sel.pricedLines === 0 ? [] : pageTexts(sel.source);
    const before = excerpt(d.source).text;
    const after = sel.pricedLines === 0 ? '' : excerpt(sel.source).text;
    c.full += chars(full); c.selected += chars(selected); c.before += before.length; c.after += after.length;
    c.linesIn += sel.linesIn; c.linesKept += sel.pricedLines === 0 ? 0 : sel.linesKept;
    if (sel.pricedLines === 0) { c.noPrice++; if (values.list) console.log(`no printed price: document ${d.source.sourceDocumentId}`); }
    else if (!sel.trimmed) c.short++;
    const v: Views = { full: full.map(squashed), selected: selected.map(squashed), before: [squashed(before)], after: [squashed(after)] };
    byInst.set(d.institutionId, [...(byInst.get(d.institutionId) ?? []), v]);
  }
  const n = { inFull: 0, inSelected: 0, inBefore: 0, inAfter: 0, lostBefore: 0 };
  const lost: string[] = [];
  for (const l of priced) {
    const views = byInst.get(l.institutionId);
    if (!views) continue;
    const any = (pick: (v: Views) => Squashed[]) => views.some((v) => shown(locate(pick(v), l.quote)));
    if (!any((v) => v.full)) continue;
    n.inFull++;
    const sel = any((v) => v.selected), bef = any((v) => v.before), aft = any((v) => v.after);
    if (sel) n.inSelected++; else lost.push(`selected text, inst ${l.institutionId}: ${l.quote.slice(0, 120)}`);
    if (bef) n.inBefore++;
    if (aft) n.inAfter++;
    if (bef && !aft) { n.lostBefore++; lost.push(`first message only, inst ${l.institutionId}: ${l.quote.slice(0, 120)}`); }
  }
  const pct = (a: number, b: number) => (b ? (100 * a / b).toFixed(2) : 'n/a');
  const cut = (a: number, b: number) => (b ? (100 * (1 - a / b)).toFixed(1) : 'n/a');
  console.log(`\n## ${name}`);
  console.log(`documents ${c.docs}; no printed price (not read) ${c.noPrice}; short, shown whole ${c.short}`);
  console.log(`lines: ${c.linesIn} in, ${c.linesKept} kept (${cut(c.linesKept, c.linesIn)}% cut)`);
  console.log(`readable text chars: ${c.full} -> selected ${c.selected} (${cut(c.selected, c.full)}% cut)`);
  console.log(`first message chars: ${c.before} -> ${c.after} (${cut(c.after, c.before)}% cut)`);
  console.log(`key lines with a price printed in the full text: ${n.inFull}`);
  console.log(`  still in the selected text: ${n.inSelected} (${pct(n.inSelected, n.inFull)}%)`);
  console.log(`  in the first message before: ${n.inBefore} (${pct(n.inBefore, n.inFull)}%), after: ${n.inAfter} (${pct(n.inAfter, n.inFull)}%); lost by the selection: ${n.lostBefore}`);
  if (values.list) for (const x of lost) console.log(`  lost: ${x}`);
}

const texts = JSON.parse(readFileSync(values.texts, 'utf8')) as Record<string, { institutionId: number; text: string; pageStarts: number[] | null }>;
measure('stored texts', Object.entries(texts).map(([id, t]) => ({
  institutionId: t.institutionId, source: storedTextSource(Number(id), t.text, t.pageStarts),
})));

if (values.files) {
  const files = JSON.parse(readFileSync(values.files, 'utf8')) as { sourceDocumentId: number; institutionId: number; filePath: string; format: Format }[];
  const docs: Doc[] = [];
  for (const f of files) {
    try {
      const source = convertSource({ filePath: f.filePath, format: f.format, sourceDocumentId: f.sourceDocumentId });
      if (!source.notConverted) docs.push({ institutionId: f.institutionId, source });
    } catch { /* not converted: Rosetta's own failure, not the selection's */ }
  }
  measure(`Magellan files (${docs.length} of ${files.length} converted)`, docs);
}
