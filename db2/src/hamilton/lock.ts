// One publish at a time: a lock file in the publish folder that records the process and the time
// it was taken. The lock is made whole in one step: the holder is written to a file of its own,
// which is then hard-linked into place (a link fails if the lock exists, so two publishes can never
// both hold it, and a lock is never seen half-written by its maker). A lock whose process is gone
// (a crashed publish) is stale and is taken over, as with the spend ledger's lock
// (src/model/file-ledger.ts). A lock that cannot be read is held, unless it is older than
// UNREADABLE_STALE_MS. Plain code.

import { linkSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

export const LOCK = '.publish.lock';
/** A lock that cannot be read is taken over only when it is older than this. */
export const UNREADABLE_STALE_MS = 60_000;

export interface LockHolder { pid: number; takenAt: string }

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

const code = (err: unknown) => (err as NodeJS.ErrnoException).code;

function unlinkIfThere(path: string): void {
  try {
    unlinkSync(path);
  } catch (err) {
    if (code(err) !== 'ENOENT') throw err;
  }
}

/** Make the lock in one step; false when a lock is already there. */
function create(path: string): boolean {
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString('hex')}`;
  const holder: LockHolder = { pid: process.pid, takenAt: new Date().toISOString() };
  writeFileSync(tmp, JSON.stringify(holder), { flag: 'wx' });
  try {
    linkSync(tmp, path);
    return true;
  } catch (err) {
    if (code(err) === 'EEXIST') return false;
    throw err;
  } finally {
    unlinkIfThere(tmp);
  }
}

function holderOf(path: string): LockHolder | null {
  try {
    const h = JSON.parse(readFileSync(path, 'utf8'));
    return Number.isInteger(h?.pid) && h.pid > 0 && typeof h.takenAt === 'string' ? h as LockHolder : null;
  } catch {
    return null;
  }
}

/** Why the lock there now is held, or null when it is stale (or already gone). */
function heldReason(path: string, now: number): string | null {
  const holder = holderOf(path);
  if (holder) {
    return processAlive(holder.pid)
      ? `another publish (process ${holder.pid}, since ${holder.takenAt}) holds ${path}` : null;
  }
  let age: number;
  try {
    age = now - statSync(path).mtimeMs;
  } catch (err) {
    if (code(err) === 'ENOENT') return null;
    throw err;
  }
  return age > UNREADABLE_STALE_MS ? null
    : `${path} is there but cannot be read; it is treated as held until it is ${UNREADABLE_STALE_MS / 1000} s old`;
}

/** Take the lock: its release, or why it is held. */
export function takeLock(outDir: string): { release: () => void } | { heldBy: string } {
  mkdirSync(outDir, { recursive: true });
  const path = join(outDir, LOCK);
  if (!create(path)) {
    const held = heldReason(path, Date.now());
    if (held) return { heldBy: held };
    unlinkIfThere(path);
    if (!create(path)) return { heldBy: `another publish took ${path} while a stale lock was being cleared` };
  }
  // Proceed only if the lock in place is ours.
  if (holderOf(path)?.pid !== process.pid) return { heldBy: `${path} is held by another publish` };
  return {
    release: () => {
      if (holderOf(path)?.pid === process.pid) unlinkIfThere(path);
    },
  };
}
