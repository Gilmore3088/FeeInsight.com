// Test helper: turns a PDF into a scanned-style PDF, each page only a grey picture with no text
// layer, so the tests need no stored scan. Pages are drawn with pdftoppm and packed back in by hand.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

interface Gray { width: number; height: number; pixels: Buffer }

/** A binary PGM file (P5, 8 bits): width, height and one byte per pixel. */
function readPgm(bytes: Buffer): Gray {
  const head = /^P5\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(bytes.subarray(0, 64).toString('latin1'));
  if (!head) throw new Error('not a binary PGM');
  const [whole, w, h] = head;
  return { width: Number(w), height: Number(h), pixels: bytes.subarray(whole.length) };
}

/** `blur` > 0 softens the picture (each pixel averaged with its right and lower neighbours that
 * many times), the way a poor scan looks. */
export function makeImagePdf(sourcePdf: string, dpi = 200, blur = 0): Buffer {
  const dir = mkdtempSync(join(tmpdir(), 'image-pdf-'));
  try {
    execFileSync('pdftoppm', ['-r', String(dpi), '-gray', sourcePdf, join(dir, 'p')]);
    const pages = readdirSync(dir).filter((f) => f.endsWith('.pgm')).sort().map((f) => readPgm(readFileSync(join(dir, f))));
    for (const g of pages) {
      for (let pass = 0; pass < blur; pass++) {
        for (let y = 0; y < g.height - 1; y++) {
          for (let x = 0; x < g.width - 1; x++) {
            const i = y * g.width + x;
            g.pixels[i] = (g.pixels[i] + g.pixels[i + 1] + g.pixels[i + g.width]) / 3;
          }
        }
      }
    }
    return packPdf(pages, dpi);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function packPdf(pages: Gray[], dpi: number): Buffer {
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  let size = 0;
  const add = (b: Buffer | string) => { const buf = Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1'); parts.push(buf); size += buf.length; };
  const obj = (n: number, body: (Buffer | string)[]) => { offsets[n - 1] = size; add(`${n} 0 obj\n`); body.forEach(add); add('\nendobj\n'); };
  add('%PDF-1.4\n');
  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  obj(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
  obj(2, [`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`]);
  pages.forEach((g, i) => {
    const n = 3 + i * 3;
    const w = (g.width * 72) / dpi, h = (g.height * 72) / dpi;
    const draw = `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} 0 0 cm /Im0 Do Q`;
    const data = deflateSync(g.pixels);
    obj(n, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w.toFixed(2)} ${h.toFixed(2)}] /Contents ${n + 1} 0 R /Resources << /XObject << /Im0 ${n + 2} 0 R >> >> >>`]);
    obj(n + 1, [`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`]);
    obj(n + 2, [`<< /Type /XObject /Subtype /Image /Width ${g.width} /Height ${g.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${data.length} >>\nstream\n`, data, '\nendstream']);
  });
  const xref = size;
  add(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
  for (const off of offsets) add(`${String(off).padStart(10, '0')} 00000 n \n`);
  add(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(parts);
}
