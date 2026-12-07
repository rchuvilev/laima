import { mkdir, rename, writeFile, readFile, open, unlink, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { LaimaError, toLaimaError } from '../contracts/errors.ts';

export async function ensureDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
}

export async function pathExists(path: string): Promise<boolean> {
  try { await stat(path); return true; } catch { return false; }
}

export async function isDirectory(path: string): Promise<boolean> {
  try { return (await stat(path)).isDirectory(); } catch { return false; }
}

/**
 * Atomic write: sibling temp file in the SAME directory (so rename stays on one
 * filesystem), fsync the data, rename, then fsync the directory so the rename
 * itself is durable. ARCHITECTURE.md §2.
 */
export async function writeFileAtomic(path: string, contents: string | Uint8Array): Promise<void> {
  const dir = dirname(path);
  await ensureDir(dir);
  const tmp = join(dir, `.${randomUUID()}.tmp`);
  try {
    const handle = await open(tmp, 'w');
    try {
      await handle.writeFile(contents);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, path);
    await syncDir(dir);
  } catch (err) {
    await unlink(tmp).catch(() => {});
    throw toLaimaError(err);
  }
}

async function syncDir(dir: string): Promise<void> {
  // Directory fsync is not supported on every platform; a failure here does not
  // invalidate the already-renamed file, so it is deliberately non-fatal.
  try {
    const handle = await open(dir, 'r');
    try { await handle.sync(); } finally { await handle.close(); }
  } catch { /* best effort */ }
}

export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await writeFileAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
}

export async function readJson<T = unknown>(path: string): Promise<T> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (err) {
    throw toLaimaError(err);
  }
  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    throw new LaimaError('E_SCHEMA_INVALID', `malformed JSON in ${path}: ${(err as Error).message}`, {
      hint: 'The file is not valid JSON. Restore it from a backup or fix it by hand.',
    });
  }
}

export async function appendLine(path: string, line: string): Promise<void> {
  await ensureDir(dirname(path));
  await writeFile(path, `${line}\n`, { flag: 'a' });
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  await new Promise<void>((res, rej) => {
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', rej);
    stream.on('end', () => res());
  });
  return hash.digest('hex');
}

export function sha256String(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Canonical JSON: object keys sorted recursively. Used by the run fingerprint
 * so that key order never changes a fingerprint.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const src = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(src).sort()) out[key] = canonicalize(src[key]);
    return out;
  }
  return value;
}
