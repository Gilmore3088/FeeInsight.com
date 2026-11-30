// One publish at a time: a lock file in the publish folder that records the process and the time
// it was taken. A lock whose process is gone (a crashed publish) is stale and is taken over, the
// same way the spend ledger's lock is (src/model/file-ledger.ts). Plain code.

import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const LOCK = '.publish.lock';

export interface LockHolder { pid: number; takenAt: string }

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function write(path: string): void {
  const holder: LockHolder = { pid: process.pid, takenAt: new Date().toISOString() };
  writeFileSync(path, JSON.stringify(holder), { flag: 'wx' });
}

function holderOf(path: string): LockHolder | null {
  try {
    const h = JSON.parse(readFileSync(path, 'utf8'));
    return Number.isInteger(h?.pid) && h.pid > 0 ? h as LockHolder : null;
  } catch {
    return null;
  }
}

/** Take the lock: its release, or why it is held. A lock with no readable holder, or whose holder
 * process is gone, is stale and taken over, still exclusively. */
export function takeLock(outDir: string): { release: () => void } | { heldBy: string } {
  mkdirSync(outDir, { recursive: true });
  const path = join(outDir, LOCK);
  try {
    write(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const holder = holderOf(path);
    if (holder && processAlive(holder.pid)) {
      return { heldBy: `another publish (process ${holder.pid}, since ${holder.takenAt}) holds ${path}` };
    }
    unlinkSync(path);
    try {
      write(path);
    } catch {
      return { heldBy: `another publish took ${path} while a stale lock was being cleared` };
    }
  }
  return {
    release: () => {
      if (holderOf(path)?.pid === process.pid) unlinkSync(path);
    },
  };
}
