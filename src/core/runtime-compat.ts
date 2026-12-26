/**
 * Minimal Bun-API shims so the bundled CLI runs on plain node.
 *
 * Why this exists: `npx laima` gives the user NODE, not bun. The bundle is
 * built from sources that call `Bun.file`, `Bun.which`, `Bun.version` and
 * friends, and the first bare-node run died with `ReferenceError: Bun is not
 * defined` — while the launcher reported exit 0, so it looked like success.
 *
 * Scope is deliberately narrow: only the APIs the CLI actually touches on a
 * read path. Anything heavier (Bun.spawn in the process runner) stays
 * bun-only, and the commands needing it say so rather than half-working.
 */

// 🔴 Import statSync here rather than calling `require('node:fs')` inline.
// A `require` inside this ESM module made the bundler treat it as CJS and
// emit src/contracts/errors.ts a SECOND time, producing two LaimaError
// classes. `instanceof` then failed across that boundary and every typed
// error was relabelled E_IO with its hint dropped — only in the bundle.
import { readFileSync, existsSync, statSync } from 'node:fs';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { dirname, join, delimiter } from 'node:path';

export const isBun = typeof globalThis.Bun !== 'undefined';

/** Runtime label used in version output and fingerprints. */
export function runtimeVersion(): string {
  // The fingerprint must distinguish runtimes: identical inputs processed by
  // different runtimes are not guaranteed to produce identical bytes, and
  // silently merging them would hand back a wrong cached result.
  return isBun ? `bun-${globalThis.Bun.version}` : `node-${process.versions.node}`;
}

export function runtimeName(): string {
  return isBun ? 'bun' : 'node';
}

export interface FileLike {
  exists(): Promise<boolean>;
  text(): Promise<string>;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
  readonly size: number;
}

/** `Bun.file` equivalent. */
export function file(path: string): FileLike {
  if (isBun) return globalThis.Bun.file(path) as FileLike;
  return {
    async exists() {
      return existsSync(path);
    },
    async text() {
      return readFile(path, 'utf8');
    },
    async json() {
      return JSON.parse(await readFile(path, 'utf8')) as unknown;
    },
    async arrayBuffer() {
      const buf = await readFile(path);
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    },
    get size() {
      try { return existsSync(path) ? statSync(path).size : 0; }
      catch { return 0; }
    },
  };
}

/** `Bun.write` equivalent; creates parent directories like Bun does. */
export async function write(path: string, data: string | ArrayBuffer | FileLike): Promise<void> {
  if (isBun) { await globalThis.Bun.write(path, data as never); return; }
  await mkdir(dirname(path), { recursive: true });
  if (typeof data === 'string') { await writeFile(path, data); return; }
  if (data instanceof ArrayBuffer) { await writeFile(path, Buffer.from(data)); return; }
  await writeFile(path, Buffer.from(await data.arrayBuffer()));
}

/** `Bun.which` equivalent: first match on PATH, or null. */
export function which(bin: string): string | null {
  if (isBun) return globalThis.Bun.which(bin);
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = join(dir, bin + ext);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

/** Reads a small file synchronously; used for /proc probes. */
export function readTextSync(path: string): string | null {
  try { return readFileSync(path, 'utf8'); } catch { return null; }
}

export async function pathExists(path: string): Promise<boolean> {
  return stat(path).then(() => true).catch(() => false);
}
