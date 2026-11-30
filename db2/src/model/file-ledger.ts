// A spend ledger kept in a file, one JSON line per call, so the cap holds across runs and not
// only within one process. Until the database ledger exists (docs/model-wrapper.md), this is it.
// One process holds a ledger at a time: two runs on one file would each count only their own
// spending, so together they could pass the cap. A lock file next to the ledger refuses the second.

import { appendFileSync, existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import type { LedgerEntry, SpendLedger } from './wrapper.ts';

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function takeLock(lockPath: string, ledgerPath: string): void {
  try {
    writeFileSync(lockPath, String(process.pid), { flag: 'wx' });
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const holder = Number(readFileSync(lockPath, 'utf8').trim());
  if (Number.isInteger(holder) && holder > 0 && processAlive(holder)) {
    throw new Error(`the ledger ${ledgerPath} is in use by process ${holder}; one run per ledger keeps the cap honest`);
  }
  // The holder is gone (a crashed run), so its lock is stale: replace it, still exclusively.
  unlinkSync(lockPath);
  writeFileSync(lockPath, String(process.pid), { flag: 'wx' });
}

export class FileLedger implements SpendLedger {
  readonly path: string;
  private readonly lockPath: string;
  private spent = 0;
  private held = true;
  private readonly onExit = () => this.release();

  constructor(path: string) {
    this.path = path;
    this.lockPath = `${path}.lock`;
    takeLock(this.lockPath, path);
    process.once('exit', this.onExit);
    if (!existsSync(path)) return;
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const cost = Number(JSON.parse(line).costUsd);
      if (!Number.isFinite(cost)) {
        this.release();
        throw new Error(`the ledger ${path} has a line with no cost; it cannot be trusted`);
      }
      this.spent += cost;
    }
  }

  total(): number { return this.spent; }

  record(entry: LedgerEntry): void {
    if (!this.held) throw new Error(`the ledger ${this.path} was released; open it again to spend`);
    appendFileSync(this.path, `${JSON.stringify({ ...entry, time: entry.time.toISOString() })}\n`);
    this.spent += entry.costUsd;
  }

  /** Give the ledger up so another run can open it. Safe to call twice. */
  release(): void {
    if (!this.held) return;
    this.held = false;
    process.removeListener('exit', this.onExit);
    try {
      if (readFileSync(this.lockPath, 'utf8').trim() === String(process.pid)) unlinkSync(this.lockPath);
    } catch {
      // Already gone: nothing to release.
    }
  }
}
