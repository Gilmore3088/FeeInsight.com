// Deming's precision split by where fees came from: plain code, no model. The practice key was
// recorded from one document per institution, so a fee read from any other document (a product
// page, a newer schedule) has no key line to match even when it is a real fee. This splits the
// score into fees from the key's own document and fees from other documents, so a key-coverage
// limit is not read as a reader failure. Measurement only: the headline precision and recall, and
// the gates, are unchanged. Rules are in docs/scoring.md, "Precision by source document".

import { isReadable, type StandardSource } from '../rosetta/convert.ts';
import { familyFeeLines, type FeeRecord } from '../fees/record.ts';
import { locate, shown, squashed } from '../deming-audit/text.ts';
import { keyFeeLines, type KeyFile } from './key-file.ts';
import { score } from './score.ts';

/** A document read on the run: its id, whose it is, its web address when known, and its text. */
export interface ReadDoc {
  textId: number; institutionId: number; url?: string | null; source?: StandardSource | null;
}

/** How a read document stands to the key's own document for its institution. `url`: the same
 * address as the key's source (or the key's own stored text). `content`: a `url` match, or the
 * document prints at least CONTENT_SHARE of the institution's key quotes (the same schedule at a
 * new address or in a newer version). */
export interface DocMatch {
  institutionId: number; url: boolean; content: boolean; keyQuotesPrinted: number; keyLines: number;
}

export const CONTENT_SHARE = 0.5;

// Query keys that only bust a cache or track a click: always (`utm_*`, `cb`, and `sfvrsn`, a
// common CMS's file-version stamp: the same file at a new upload number), or only when the value
// is a version, timestamp or hash (`v`, `ver`, `t`: "v=2", not "t=feeschedule"). Every other key
// names a different page.
const NOISE_KEY = /^(?:utm_.*|cb|sfvrsn)$/i;
const VERSION_KEY = /^(?:v|ver|t)$/i;
const VERSION_VALUE = /^(?:[\d._-]+|[0-9a-f]{6,})$/i;
const isNoise = (kv: string) => {
  const [k, v = ''] = kv.split('=', 2);
  return NOISE_KEY.test(k) || (VERSION_KEY.test(k) && VERSION_VALUE.test(v));
};

/** One web address in one spelling: scheme, `www.`, fragment and end slash dropped, the host and
 * path in lower case, and the query kept as written (its keys sorted) except cache-busting and
 * tracking keys (`isNoise`). */
export function sameAddress(u: string | null | undefined): string {
  const t = (u ?? '').trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/#.*$/, '');
  const [path, query = ''] = t.split('?', 2);
  const kept = query.split('&').filter((kv) => kv && !isNoise(kv)).sort();
  return path.toLowerCase().replace(/\/+$/, '') + (kept.length ? `?${kept.join('&')}` : '');
}

export function matchDocuments(key: KeyFile, docs: ReadDoc[]): Map<number, DocMatch> {
  const out = new Map<number, DocMatch>();
  for (const d of docs) {
    const inst = key.institutions.find((i) => i.institutionId === d.institutionId);
    const own = inst?.documents ?? [];
    const addr = sameAddress(d.url);
    // A key's own stored text has a text id below FILE_ID_BASE (src/atlas/record.ts) and a stored
    // file an id at or above it, so a file's id can never equal a key document's text id.
    const url = own.some((o) => o.textId === d.textId || (addr !== '' && sameAddress(o.url) === addr));
    const quotes = key.lines.filter((l) => l.institutionId === d.institutionId).map((l) => l.quote);
    const texts = (d.source?.pages ?? []).filter(isReadable)
      .flatMap((p) => [p.text, p.altText ?? ''].filter(Boolean).map(squashed));
    const printed = texts.length ? quotes.filter((q) => shown(locate(texts, q))).length : 0;
    const content = url || (quotes.length > 0 && printed / quotes.length >= CONTENT_SHARE);
    out.set(d.textId, { institutionId: d.institutionId, url, content, keyQuotesPrinted: printed, keyLines: quotes.length });
  }
  return out;
}

/** One side of the split, scored against the whole key. */
export interface SourcePart {
  documents: number; fees: number; precision: number | null; recall: number | null;
  matched: number; wrongPrice: number; extra: number; againstUnscored: number;
}
export interface SourceSplit { own: SourcePart; other: SourcePart }
/** The split under both readings of "the key's own document". */
export interface BySource { url: SourceSplit; content: SourceSplit; institutionsWithOwnUrl: number; institutionsWithOwnContent: number }

type Row = { family?: string | null; record: FeeRecord; verdict?: string };

function part(key: KeyFile, rows: Row[], docs: Set<number>): SourcePart {
  const mine = rows.filter((r) => docs.has(r.record.sourceDocumentId));
  const fees = familyFeeLines(mine);
  const { total } = score(keyFeeLines(key), fees);
  return {
    documents: docs.size, fees: total.readerFees, precision: total.precision, recall: total.recall,
    matched: total.matched, wrongPrice: total.wrongPrice, extra: total.extra, againstUnscored: total.againstUnscored,
  };
}

/** Score the kept fees twice under each reading: only fees from the key's own document, then only
 * fees from other documents. Fees on documents not in `matches` are left out of both. */
export function scoreBySource(key: KeyFile, rows: Row[], matches: Map<number, DocMatch>): BySource {
  const ids = [...matches.keys()];
  const split = (own: (m: DocMatch) => boolean): SourceSplit => ({
    own: part(key, rows, new Set(ids.filter((id) => own(matches.get(id)!)))),
    other: part(key, rows, new Set(ids.filter((id) => !own(matches.get(id)!)))),
  });
  const institutions = (own: (m: DocMatch) => boolean) =>
    new Set([...matches.values()].filter(own).map((m) => m.institutionId)).size;
  return {
    url: split((m) => m.url), content: split((m) => m.content),
    institutionsWithOwnUrl: institutions((m) => m.url), institutionsWithOwnContent: institutions((m) => m.content),
  };
}
