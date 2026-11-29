// A spend ledger kept in a file, one JSON line per call, so the cap holds across runs and not
// only within one process. Until the database ledger exists (docs/model-wrapper.md), this is it.

import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import type { LedgerEntry, SpendLedger } from './wrapper.ts';

export class FileLedger implements SpendLedger {
  readonly path: string;
  private spent = 0;
  constructor(path: string) {
    this.path = path;
    if (!existsSync(path)) return;
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const cost = Number(JSON.parse(line).costUsd);
      if (!Number.isFinite(cost)) throw new Error(`the ledger ${path} has a line with no cost; it cannot be trusted`);
      this.spent += cost;
    }
  }
  total(): number { return this.spent; }
  record(entry: LedgerEntry): void {
    appendFileSync(this.path, `${JSON.stringify({ ...entry, time: entry.time.toISOString() })}\n`);
    this.spent += entry.costUsd;
  }
}
