// Rosetta's image reading: plain code, no model. A page marked for image reading is drawn as a
// picture with pdftoppm and read with tesseract, both run on this machine at no cost. The words
// and their confidence come from tesseract's TSV output, and the lines are rebuilt from where the
// words sit, so a table row stays on one line. Each page is read twice, the second time from a
// picture drawn at another resolution, so the quote check can ask that both readings agree on a
// price. Readings are cached by file, page and tool versions, so a re-run does not read again.
// Rules are written out in docs/converter.md. Change them there and here together.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

/** Changes whenever the same picture could give different text (settings or line building). */
export const OCR_VERSION = 'rosetta-ocr-1';
export const OCR_DPI = 300;             // the usual resolution for tesseract on printed text
export const CHECK_DPI = 200;           // the second reading: other pixels, so not the same misreads
export const PAGE_TIMEOUT_MS = 120_000; // per tool, per page; a page that takes longer is not read
/** A page whose words average under this confidence is stored but flagged, and the quote check
 * takes no price from it. */
export const MIN_PAGE_CONFIDENCE = 80;
export const DEFAULT_CACHE_DIR = join(homedir(), '.cache', 'feeinsight-db2', 'rosetta-ocr');

export interface OcrTools { tesseract: string; pdftoppm: string }
export interface OcrOptions { cacheDir?: string; tools?: Partial<OcrTools> }

export interface OcrReading {
  text: string;                 // lines rebuilt from word positions (a table row on one line)
  altText: string;              // tesseract's own reading order, line by line
  confidence: number | null;    // mean word confidence, 0 to 100; null when no word was found
  checkText: string;            // the second reading, used only to confirm figures
}

/** A page could not be read from its image: the tool is missing, timed out or failed. */
export class OcrError extends Error {
  constructor(message: string) { super(message); this.name = 'OcrError'; }
}

const versions = new Map<string, string>();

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

/** The tool's version line, asked once per process; it is part of the cache key. */
function toolVersion(tool: string, flag: string, what: string): string {
  const known = versions.get(tool);
  if (known) return known;
  try {
    const r = execFileSync(tool, [flag], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] });
    versions.set(tool, r.trim().split('\n')[0]);
  } catch (err: any) {
    if (err?.code === 'ENOENT') {
      throw new OcrError(`${what} is not installed, so the page was not read from its image`);
    }
    // pdftoppm prints its version to stderr
    const line = String(err?.stderr ?? '').trim().split('\n')[0];
    if (!line) throw new OcrError(`${what} did not say its version`);
    versions.set(tool, line);
  }
  return versions.get(tool)!;
}

interface Word { block: number; par: number; line: number; left: number; top: number; width: number; height: number; conf: number; text: string }

/** Words from tesseract's TSV (level 5 rows), in its reading order. */
export function parseTsv(tsv: string): Word[] {
  const words: Word[] = [];
  for (const row of tsv.split('\n').slice(1)) {
    const c = row.split('\t');
    if (c.length < 12 || c[0] !== '5') continue;
    const text = c.slice(11).join('\t').trim();
    if (!text) continue;
    const [block, par, line, , left, top, width, height] = c.slice(2, 10).map(Number);
    words.push({ block, par, line, left, top, width, height, conf: Number(c[10]), text });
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
 * other's height are one row, read left to right), and tesseract's own order. */
export function buildText(words: Word[]): { text: string; altText: string } {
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

  const rows: Line[][] = [];
  for (const l of [...lines].sort((a, b) => a.top - b.top || a.left - b.left)) {
    const mid = (l.top + l.bottom) / 2;
    const row = rows.find((r) => r.some((o) => {
      const oMid = (o.top + o.bottom) / 2;
      return Math.abs(mid - oMid) < Math.min(l.height, o.height) / 2;
    }));
    if (row) row.push(l); else rows.push([l]);
  }
  const text = rows
    .map((r) => joinWords(r.sort((a, b) => a.left - b.left).flatMap((l) => l.words)))
    .join('\n');
  return { text, altText };
}

export function readingFromTsv(tsv: string, checkTsv: string): OcrReading {
  const words = parseTsv(tsv);
  const scored = words.filter((w) => w.conf >= 0);
  const confidence = scored.length
    ? Math.round((scored.reduce((n, w) => n + w.conf, 0) / scored.length) * 10) / 10
    : null;
  return { ...buildText(words), confidence, checkText: buildText(parseTsv(checkTsv)).text };
}

/** Read one page from its image: a PDF page (drawn first) or a picture file (page 1).
 * Throws OcrError when it cannot; the caller records the reason on the page. */
export function readPageImage(
  filePath: string, kind: 'pdf' | 'image', page: number, fileSha256: string, opts: OcrOptions = {},
): OcrReading {
  const tools: OcrTools = { tesseract: 'tesseract', pdftoppm: 'pdftoppm', ...opts.tools };
  const key = createHash('sha256').update(JSON.stringify({
    fileSha256, page, kind, OCR_VERSION, OCR_DPI, CHECK_DPI,
    tesseract: toolVersion(tools.tesseract, '--version', 'tesseract'),
    pdftoppm: kind === 'pdf' ? toolVersion(tools.pdftoppm, '-v', 'pdftoppm') : null,
  })).digest('hex');
  const cacheDir = opts.cacheDir ?? DEFAULT_CACHE_DIR;
  const cached = join(cacheDir, `${key}.json`);
  try { return JSON.parse(readFileSync(cached, 'utf8')) as OcrReading; } catch { /* not read before */ }

  const work = mkdtempSync(join(tmpdir(), 'rosetta-ocr-'));
  try {
    // A PDF page is drawn twice, at two resolutions. A picture file has one set of pixels, so its
    // second reading treats it as one block of text instead of finding columns first.
    const read = (dpi: number, psm: string) => {
      if (kind === 'image') return runTool(tools.tesseract, [filePath, 'stdout', '-l', 'eng', '--psm', psm, 'tsv'], 'tesseract');
      const n = String(page), name = join(work, `page-${dpi}`);
      runTool(tools.pdftoppm, ['-r', String(dpi), '-gray', '-png', '-f', n, '-l', n, '-singlefile', filePath, name], 'pdftoppm');
      return runTool(tools.tesseract, [`${name}.png`, 'stdout', '--dpi', String(dpi), '-l', 'eng', '--psm', psm, 'tsv'], 'tesseract');
    };
    const reading = readingFromTsv(read(OCR_DPI, '3'), kind === 'image' ? read(OCR_DPI, '6') : read(CHECK_DPI, '3'));
    mkdirSync(cacheDir, { recursive: true });
    const part = `${cached}.${process.pid}.part`;
    writeFileSync(part, JSON.stringify(reading));
    renameSync(part, cached); // whole or not at all, so a stopped run leaves no half file
    return reading;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
