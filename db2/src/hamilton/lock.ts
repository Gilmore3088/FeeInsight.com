// One publish at a time: a lock file in the publish folder that records the process and the time
// it was taken. Two publishes cannot both hold it, with one known exception: two publishes
// starting at the same instant after a takeover crashed mid-step could both clear the leftover
// break lock (check-then-delete). With one operator this is close to impossible.
// - A lock is made in one step: the holder is written to a file of its own, which is then
//   hard-linked into place. A link fails when the lock is there, and the lock is never seen
//   half-written.
// - Taking over a stale lock (its process is gone, or it cannot be read and is over
//   UNREADABLE_STALE_MS old) is itself guarded by a second lock, `.publish.lock.break`, made the
//   same way. Only the holder of the break lock may re-check, delete and re-make the main lock, so
//   two publishes that both found the same stale lock cannot both replace it. A break lock left by
//   a crash is stale after UNREADABLE_STALE_MS, or at once when its process is gone.
// The spend ledger's lock (src/model/file-ledger.ts) is the model for the stale-process rule.

import { linkSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

export const LOCK = '.publish.lock';
export const BREAK_LOCK = `${LOCK}.break`;
/** A lock that cannot be read, and a break lock of any kind, is stale only past this age. */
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

/** Make a lock in one step; false when one is already there. */
function create(path: string): boolean {
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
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

/** Age of the file in ms, or null when it is gone. */
function ageOf(path: string): number | null {
  try {
    return Date.now() - statSync(path).mtimeMs;
  } catch (err) {
    if (code(err) === 'ENOENT') return null;
    throw err;
  }
}

/** Why the lock there now is held, or null when it is stale (or already gone). */
function heldReason(path: string): string | null {
  const holder = holderOf(path);
  if (holder) {
    return processAlive(holder.pid)
      ? `another publish (process ${holder.pid}, since ${holder.takenAt}) holds ${path}` : null;
  }
  const age = ageOf(path);
  return age == null || age > UNREADABLE_STALE_MS ? null
    : `${path} is there but cannot be read; it is treated as held until it is ${UNREADABLE_STALE_MS / 1000} s old`;
}

/** The break lock: made, or taken over when its holder is gone or it is past the stale age. */
function takeBreakLock(path: string): boolean {
  if (create(path)) return true;
  const holder = holderOf(path);
  const age = ageOf(path);
  const stale = age == null || age > UNREADABLE_STALE_MS || (holder != null && !processAlive(holder.pid));
  if (!stale) return false;
  unlinkIfThere(path);
  return create(path);
}

/** Take the lock: its release, or why it is held. */
export function takeLock(outDir: string): { release: () => void } | { heldBy: string } {
  mkdirSync(outDir, { recursive: true });
  const path = join(outDir, LOCK);
  if (!create(path)) {
    const held = heldReason(path);
    if (held) return { heldBy: held };
    // Stale: replace it only while holding the break lock, after checking again under it.
    const breakPath = join(outDir, BREAK_LOCK);
    if (!takeBreakLock(breakPath)) return { heldBy: `another publish is clearing a stale lock (${breakPath})` };
    try {
      const stillHeld = heldReason(path);
      if (stillHeld) return { heldBy: stillHeld };
      unlinkIfThere(path);
      if (!create(path)) return { heldBy: `${path} was made by another publish while a stale lock was cleared` };
    } finally {
      if (holderOf(breakPath)?.pid === process.pid) unlinkIfThere(breakPath);
    }
  }
  // Go on only if the lock in place is ours.
  if (holderOf(path)?.pid !== process.pid) return { heldBy: `${path} is held by another publish` };
  return {
    release: () => {
      if (holderOf(path)?.pid === process.pid) unlinkIfThere(path);
    },
  };
}
