// Rosetta's image reading: plain code, no model. A page marked for image reading is drawn as a
// picture with pdftoppm and read with tesseract, both run on this machine at no cost. The words
// and their confidence come from tesseract's TSV output, and the lines are rebuilt from where the
// words sit, so a table row stays on one line. Tesseract's hOCR output gives how sure it is of
// each character, kept for every word with a digit. Each page is read twice, the second time from
// a picture drawn at another resolution, so the quote check can ask that both readings agree.
// Readings are cached by file, page, tool versions and language data, so a re-run reads nothing.
// Rules are written out in docs/converter.md. Change them there and here together.

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/** Changes whenever the same picture could give different text (settings or line building). */
export const OCR_VERSION = 'rosetta-ocr-2';
export const OCR_DPI = 300;             // the usual resolution for tesseract on printed text
export const CHECK_DPI = 200;           // the second reading: other pixels, so not the same misreads
export const PAGE_TIMEOUT_MS = 120_000; // per tool, per page; a page that takes longer is not read
/** A page whose words average under this confidence is stored but flagged, and the quote check
 * takes no price from it. */
export const MIN_PAGE_CONFIDENCE = 80;
/** A quoted price whose characters (digits, $, point, comma, %) tesseract read under this confidence is
 * not taken. docs/converter.md says how it was chosen. */
export const MIN_FIGURE_CONFIDENCE = 97;
/** A document gets at most this many pages read from images, and this much time for them; the
 * rest are recorded as not read. */
export const MAX_OCR_PAGES = 60;
export const DOC_OCR_MS = 15 * 60_000;
export const DEFAULT_CACHE_DIR = join(homedir(), '.cache', 'feeinsight-db2', 'rosetta-ocr');

export interface OcrTools { tesseract: string; pdftoppm: string }
export interface OcrOptions { cacheDir?: string; tools?: Partial<OcrTools> }

/** A word with a digit in it: which line of `text` it is on, and how sure tesseract was of the
 * word and of its least certain price character. */
export interface OcrFigure { line: number; word: string; wordConf: number; charConf: number | null }

export interface OcrReading {
  text: string;                 // lines rebuilt from word positions (a table row on one line)
  altText: string;              // tesseract's own reading order, line by line
  confidence: number | null;    // mean word confidence, 0 to 100; null when no word was found
  checkText: string;            // the second reading, used only to confirm quotes
  figures: OcrFigure[];         // every word with a digit
}

/** A page could not be read from its image: the tool is missing, timed out or failed. */
export class OcrError extends Error {
  constructor(message: string) { super(message); this.name = 'OcrError'; }
}

const known = new Map<string, string>();

function runTool(tool: string, args: string[], what: string): string {
  try {
    return execFileSync(tool, args, {
      encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: PAGE_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err: any) {
    if (err?.code === 'ENOENT') {
      throw new OcrError(`${what} is not installed, so the page was not read from its image`);
    }
    if (err?.signal) throw new OcrError(`${what} took over ${PAGE_TIMEOUT_MS / 1000} seconds on the page and was stopped`);
    const said = String(err?.stderr ?? '').trim().split('\n').pop();
    throw new OcrError(`${what} could not read the page${said ? `: ${said}` : ''}`);
  }
}

/** What a tool says about itself (stdout and stderr together), asked once per process. */
function ask(tool: string, flag: string, what: string): string {
  const id = `${tool} ${flag}`;
  if (known.has(id)) return known.get(id)!;
  // Some tools answer on stderr (pdftoppm -v), some with an error code, so both are read.
  const r = spawnSync(tool, [flag], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] });
  if ((r.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') {
    throw new OcrError(`${what} is not installed, so the page was not read from its image`);
  }
  const said = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  if (!said.trim()) throw new OcrError(`${what} did not answer ${flag}`);
  known.set(id, said.trim());
  return said.trim();
}

/** Everything that decides what tesseract reads: its version with its libraries (leptonica among
 * them), and the English language data it uses, by content. Part of the cache key. */
function tesseractIdentity(tesseract: string): string {
  const id = `${tesseract} identity`;
  if (known.has(id)) return known.get(id)!;
  const version = ask(tesseract, '--version', 'tesseract');
  const dir = /"([^"]+)"/.exec(ask(tesseract, '--list-langs', 'tesseract'))?.[1];
  let data: string;
  try {
    data = createHash('sha256').update(readFileSync(join(dir ?? '', 'eng.traineddata'))).digest('hex');
  } catch {
    throw new OcrError('tesseract has no English language data (eng.traineddata), so the page was not read');
  }
  known.set(id, `${version}\neng.traineddata ${data}`);
  return known.get(id)!;
}

interface Word {
  block: number; par: number; line: number; left: number; top: number; width: number; height: number;
  conf: number; text: string; charConf: number | null;
}

/** For each word (by its top left corner), the lowest confidence of its price characters, from
 * tesseract's hOCR with character boxes. */
export function hocrCharConf(hocr: string): Map<string, number> {
  const out = new Map<string, number>();
  let key: string | null = null;
  for (const m of hocr.matchAll(/<span class='(ocrx_word|ocrx_cinfo)'[^>]*?title='([^']*)'[^>]*>([^<]*)/g)) {
    if (m[1] === 'ocrx_word') {
      const b = /bbox (\d+) (\d+)/.exec(m[2]);
      key = b ? `${b[1]},${b[2]}` : null;
      continue;
    }
    const conf = Number(/x_conf ([\d.]+)/.exec(m[2])?.[1]);
    if (key && /[\d$%.,]/.test(m[3]) && Number.isFinite(conf)) out.set(key, Math.min(out.get(key) ?? 100, conf));
  }
  return out;
}

/** Words from tesseract's TSV (level 5 rows), in its reading order. */
export function parseTsv(tsv: string, charConf = new Map<string, number>()): Word[] {
  const words: Word[] = [];
  for (const row of tsv.split('\n').slice(1)) {
    const c = row.split('\t');
    if (c.length < 12 || c[0] !== '5') continue;
    const text = c.slice(11).join('\t').trim();
    if (!text) continue;
    const [block, par, line, , left, top, width, height] = c.slice(2, 10).map(Number);
    words.push({
      block, par, line, left, top, width, height, conf: Number(c[10]), text,
      charConf: charConf.get(`${left},${top}`) ?? null,
    });
  }
  return words;
}

interface Line { left: number; top: number; bottom: number; height: number; words: Word[] }

function joinWords(words: Word[]): string {
  let out = '';
  words.forEach((w, i) => {
    if (i > 0) {
      const prev = words[i - 1];
      const gap = w.left - (prev.left + prev.width);
      out += gap > 2 * Math.max(prev.height, w.height) ? '   ' : ' '; // a wide gap is a column
    }
    out += w.text;
  });
  return out;
}

/** The page's text two ways: lines rebuilt by position (lines whose middles fall within each
 * other's height are one row, read left to right), and tesseract's own order. `rows` holds the
 * words of each line of `text`. */
export function buildText(words: Word[]): { text: string; altText: string; rows: Word[][] } {
  const lines: Line[] = [];
  for (const w of words) {
    const last = lines[lines.length - 1];
    const prev = last?.words[last.words.length - 1];
    if (last && prev && prev.block === w.block && prev.par === w.par && prev.line === w.line) {
      last.words.push(w);
      last.top = Math.min(last.top, w.top);
      last.bottom = Math.max(last.bottom, w.top + w.height);
    } else {
      lines.push({ left: w.left, top: w.top, bottom: w.top + w.height, height: 0, words: [w] });
    }
  }
  for (const l of lines) l.height = l.bottom - l.top;
  const altText = lines.map((l) => joinWords(l.words)).join('\n');

  const grouped: Line[][] = [];
  for (const l of [...lines].sort((a, b) => a.top - b.top || a.left - b.left)) {
    const mid = (l.top + l.bottom) / 2;
    const row = grouped.find((r) => r.some((o) => {
      const oMid = (o.top + o.bottom) / 2;
      return Math.abs(mid - oMid) < Math.min(l.height, o.height) / 2;
    }));
    if (row) row.push(l); else grouped.push([l]);
  }
  const rows = grouped.map((r) => r.sort((a, b) => a.left - b.left).flatMap((l) => l.words));
  return { text: rows.map(joinWords).join('\n'), altText, rows };
}

const round = (n: number) => Math.round(n * 10) / 10;

export function readingFromOutput(tsv: string, hocr: string, checkTsv: string): OcrReading {
  const words = parseTsv(tsv, hocrCharConf(hocr));
  const scored = words.filter((w) => w.conf >= 0);
  const confidence = scored.length ? round(scored.reduce((n, w) => n + w.conf, 0) / scored.length) : null;
  const { text, altText, rows } = buildText(words);
  const figures = rows.flatMap((r, line) => r.filter((w) => /\d/.test(w.text)).map((w) => ({
    line, word: w.text, wordConf: round(w.conf), charConf: w.charConf == null ? null : round(w.charConf),
  })));
  return { text, altText, confidence, checkText: buildText(parseTsv(checkTsv)).text, figures };
}

/** Read one page from its image: a PDF page (drawn first) or a picture file (page 1).
 * Throws OcrError when it cannot; the caller records the reason on the page. */
export function readPageImage(
  filePath: string, kind: 'pdf' | 'image', page: number, fileSha256: string, opts: OcrOptions = {},
): OcrReading {
  const tools: OcrTools = { tesseract: 'tesseract', pdftoppm: 'pdftoppm', ...opts.tools };
  const file = resolve(filePath); // absolute, so a file name can never be taken for an option
  const key = createHash('sha256').update(JSON.stringify({
    fileSha256, page, kind, OCR_VERSION, OCR_DPI, CHECK_DPI,
    tesseract: tesseractIdentity(tools.tesseract),
    pdftoppm: kind === 'pdf' ? ask(tools.pdftoppm, '-v', 'pdftoppm') : null,
  })).digest('hex');
  const cacheDir = resolve(opts.cacheDir ?? DEFAULT_CACHE_DIR);
  const cached = join(cacheDir, `${key}.json`);
  try { return JSON.parse(readFileSync(cached, 'utf8')) as OcrReading; } catch { /* not read before */ }

  const work = mkdtempSync(join(tmpdir(), 'rosetta-ocr-'));
  try {
    // A PDF page is drawn twice, at two resolutions. A picture file has one set of pixels, so its
    // second reading treats it as one block of text instead of finding columns first.
    const read = (dpi: number, psm: string, out: string) => {
      let picture = file;
      const dpiArgs: string[] = [];
      if (kind === 'pdf') {
        const n = String(page);
        const name = join(work, `page-${dpi}`);
        runTool(tools.pdftoppm, ['-r', String(dpi), '-gray', '-png', '-f', n, '-l', n, '-singlefile', file, name], 'pdftoppm');
        picture = `${name}.png`;
        dpiArgs.push('--dpi', String(dpi));
      }
      const base = join(work, out);
      runTool(tools.tesseract, [picture, base, ...dpiArgs, '-l', 'eng', '--psm', psm, '-c', 'hocr_char_boxes=1', 'tsv', 'hocr'], 'tesseract');
      return { tsv: readFileSync(`${base}.tsv`, 'utf8'), hocr: readFileSync(`${base}.hocr`, 'utf8') };
    };
    const main = read(OCR_DPI, '3', 'main');
    const check = kind === 'image' ? read(OCR_DPI, '6', 'check') : read(CHECK_DPI, '3', 'check');
    const reading = readingFromOutput(main.tsv, main.hocr, check.tsv);
    mkdirSync(cacheDir, { recursive: true });
    const part = `${cached}.${process.pid}.part`;
    writeFileSync(part, JSON.stringify(reading));
    renameSync(part, cached); // whole or not at all, so a stopped run leaves no half file
    return reading;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
