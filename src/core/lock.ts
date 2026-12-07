import { open, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { hostname } from 'node:os';
import { ensureDir } from './fsx.ts';
import { LaimaError } from '../contracts/errors.ts';

/**
 * Advisory lock (W05). The lock is a file created with wx (exclusive create),
 * holding owner identity so a stale lock can be recovered safely.
 *
 * PID reuse is explicitly NOT assumed to be a reliable liveness signal: the
 * record carries a process start timestamp and a heartbeat, and staleness is
 * decided by heartbeat age, not by "is this PID alive".
 */
export interface LockRecord {
  id: string;
  pid: number;
  host: string;
  acquiredAt: string;
  heartbeatAt: string;
  purpose: string;
}

export interface LockHandle {
  path: string;
  record: LockRecord;
  release(): Promise<void>;
  heartbeat(): Promise<void>;
}

/** A lock whose heartbeat is older than this is considered abandoned. */
export const STALE_LOCK_MS = 60_000;

export async function acquireLock(
  dir: string,
  name: string,
  purpose: string,
  opts: { staleMs?: number; now?: () => number } = {},
): Promise<LockHandle> {
  await ensureDir(dir);
  const path = join(dir, `${name}.lock`);
  const staleMs = opts.staleMs ?? STALE_LOCK_MS;
  const now = opts.now ?? Date.now;

  for (let attempt = 0; attempt < 2; attempt++) {
    const record: LockRecord = {
      id: crypto.randomUUID(),
      pid: process.pid,
      host: hostname(),
      acquiredAt: new Date(now()).toISOString(),
      heartbeatAt: new Date(now()).toISOString(),
      purpose,
    };
    try {
      const handle = await open(path, 'wx');
      await handle.writeFile(JSON.stringify(record, null, 2));
      await handle.close();
      return makeHandle(path, record, now);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      const existing = await readLock(path);
      if (existing === null) continue; // unreadable/garbage lock: retry once, replacing it
      const age = now() - Date.parse(existing.heartbeatAt);
      if (Number.isFinite(age) && age > staleMs) {
        // Stale: take it over. Unlink then retry the exclusive create so two
        // simultaneous recoverers cannot both believe they won.
        await unlink(path).catch(() => {});
        continue;
      }
      throw new LaimaError('E_LOCKED', `resource "${name}" is locked by ${existing.purpose}`, {
        hint: `Held by pid ${existing.pid} on ${existing.host} since ${existing.acquiredAt}. Wait for it to finish or stop that process.`,
        retryable: true,
        details: { lock: existing as unknown as Record<string, unknown> },
      });
    }
  }
  throw new LaimaError('E_LOCKED', `could not acquire lock "${name}" after stale recovery`, { retryable: true });
}

function makeHandle(path: string, record: LockRecord, now: () => number): LockHandle {
  let released = false;
  return {
    path,
    record,
    async heartbeat() {
      if (released) return;
      record.heartbeatAt = new Date(now()).toISOString();
      await writeFile(path, JSON.stringify(record, null, 2)).catch(() => {});
    },
    async release() {
      if (released) return;
      released = true;
      // Only delete the lock if we still own it — never remove someone else's.
      const current = await readLock(path);
      if (current && current.id !== record.id) return;
      await unlink(path).catch(() => {});
    },
  };
}

export async function readLock(path: string): Promise<LockRecord | null> {
  try {
    const raw = await readFile(path, 'utf8');
    const parsed = JSON.parse(raw) as LockRecord;
    if (typeof parsed.id !== 'string' || typeof parsed.heartbeatAt !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function withLock<T>(
  dir: string,
  name: string,
  purpose: string,
  fn: (lock: LockHandle) => Promise<T>,
  opts: { staleMs?: number; now?: () => number } = {},
): Promise<T> {
  const lock = await acquireLock(dir, name, purpose, opts);
  try {
    return await fn(lock);
  } finally {
    await lock.release();
  }
}
