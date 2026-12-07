import { describe, expect, test, beforeEach, afterEach } from 'bun:test';
import { mkdtemp, rm, mkdir, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveWithin, isInside, laimaHome, resolveProjectRoot } from '../../src/core/paths.ts';
import { acquireLock, readLock, withLock } from '../../src/core/lock.ts';
import { canonicalJson, writeFileAtomic, readJson, writeJsonAtomic } from '../../src/core/fsx.ts';
import { computeFingerprint } from '../../src/core/run/fingerprint.ts';
import { LaimaError } from '../../src/contracts/errors.ts';
import { makeStep } from '../../src/core/project/step-factory.ts';
import { requireRecipe } from '../../src/core/catalog/recipes.ts';
import type { ScannedFile } from '../../src/core/context/scanner.ts';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'laima-test-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('path containment (S02)', () => {
  test('isInside is true for a child and the root itself', () => {
    expect(isInside('/a/b', '/a/b/c')).toBe(true);
    expect(isInside('/a/b', '/a/b')).toBe(true);
  });

  test('isInside is false for a sibling with a shared prefix', () => {
    // The classic prefix bug: /a/bc must NOT count as inside /a/b.
    expect(isInside('/a/b', '/a/bc')).toBe(false);
  });

  test('a ../ traversal is rejected', () => {
    expect(() => resolveWithin(dir, '../escape')).toThrow(LaimaError);
  });

  test('an absolute path outside the root is rejected', () => {
    expect(() => resolveWithin(dir, '/etc/passwd')).toThrow(LaimaError);
  });

  test('a relative path inside the root resolves', () => {
    expect(resolveWithin(dir, 'sub/file.txt')).toBe(join(dir, 'sub/file.txt'));
  });

  test('a symlink pointing outside the root is rejected', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'laima-outside-'));
    await writeFile(join(outside, 'secret.txt'), 'secret');
    await symlink(outside, join(dir, 'link'));
    try {
      expect(() => resolveWithin(dir, 'link/secret.txt')).toThrow(LaimaError);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  test('the thrown error carries the dedicated code', () => {
    try {
      resolveWithin(dir, '../x');
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as LaimaError).code).toBe('E_PATH_FORBIDDEN');
    }
  });
});

describe('laimaHome', () => {
  test('LAIMA_HOME overrides the platform default', () => {
    expect(laimaHome({ LAIMA_HOME: '/custom/home' } as NodeJS.ProcessEnv)).toBe('/custom/home');
  });
  test('without an override it is not the repository', () => {
    expect(laimaHome({} as NodeJS.ProcessEnv)).not.toBe(process.cwd());
  });
});

describe('resolveProjectRoot', () => {
  test('accepts a directory', () => {
    expect(resolveProjectRoot('/a/b')).toBe('/a/b');
  });
  test('accepts a path to project.json and returns its directory', () => {
    expect(resolveProjectRoot('/a/b/project.json')).toBe('/a/b');
  });
});

describe('locks (W05)', () => {
  test('a second acquire of a live lock fails with E_LOCKED', async () => {
    const first = await acquireLock(dir, 'x', 'first');
    await expect(acquireLock(dir, 'x', 'second')).rejects.toThrow(LaimaError);
    await first.release();
  });

  test('after release the lock can be taken again', async () => {
    const first = await acquireLock(dir, 'x', 'first');
    await first.release();
    const second = await acquireLock(dir, 'x', 'second');
    expect(second.record.purpose).toBe('second');
    await second.release();
  });

  test('a stale lock is recovered rather than blocking forever', async () => {
    const held = await acquireLock(dir, 'x', 'abandoned');
    // Simulate a process that died: its heartbeat stops advancing.
    const future = Date.now() + 10 * 60 * 1000;
    const second = await acquireLock(dir, 'x', 'recoverer', { now: () => future });
    expect(second.record.purpose).toBe('recoverer');
    await second.release();
    void held;
  });

  test('releasing does not delete a lock owned by someone else', async () => {
    const first = await acquireLock(dir, 'x', 'first');
    const future = Date.now() + 10 * 60 * 1000;
    const second = await acquireLock(dir, 'x', 'second', { now: () => future });
    await first.release();                       // first no longer owns it
    expect((await readLock(second.path))?.purpose).toBe('second');
    await second.release();
  });

  test('withLock releases even when the body throws', async () => {
    await expect(withLock(dir, 'x', 'boom', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    const after = await acquireLock(dir, 'x', 'next');
    expect(after.record.purpose).toBe('next');
    await after.release();
  });
});

describe('atomic writes', () => {
  test('a write replaces content completely', async () => {
    const path = join(dir, 'f.json');
    await writeJsonAtomic(path, { a: 1 });
    await writeJsonAtomic(path, { b: 2 });
    expect(await readJson<{ b: number }>(path)).toEqual({ b: 2 });
  });

  test('no temp files are left behind', async () => {
    const path = join(dir, 'f.txt');
    await writeFileAtomic(path, 'x');
    const { readdir } = await import('node:fs/promises');
    expect((await readdir(dir)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  test('malformed JSON produces a schema error, not a crash', async () => {
    const path = join(dir, 'bad.json');
    await writeFile(path, '{not json');
    await expect(readJson(path)).rejects.toThrow(LaimaError);
  });
});

describe('canonicalJson', () => {
  test('key order does not change the output', () => {
    expect(canonicalJson({ b: 1, a: 2 })).toBe(canonicalJson({ a: 2, b: 1 }));
  });
  test('nested key order does not change the output', () => {
    expect(canonicalJson({ x: { b: 1, a: 2 } })).toBe(canonicalJson({ x: { a: 2, b: 1 } }));
  });
  test('array order DOES matter', () => {
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
  });
});

describe('run fingerprint (W03)', () => {
  const recipe = requireRecipe('builtin-chunk-text');

  async function fileFixture(name: string, content: string): Promise<ScannedFile> {
    const abs = join(dir, name);
    await mkdir(join(abs, '..'), { recursive: true });
    await writeFile(abs, content);
    return {
      relativePath: name, absolutePath: abs, bytes: content.length,
      mimeType: 'text/plain', modality: 'text', detection: 'magic',
      typeMismatch: false, role: null,
    };
  }

  test('identical inputs give an identical fingerprint', async () => {
    const step = makeStep({ id: 's', taskId: 'chunk', inputPath: 'in' });
    const f = [await fileFixture('a.txt', 'hello')];
    const a = await computeFingerprint({ step, recipe, engineVersion: '1', parameters: { size: 10 }, files: f });
    const b = await computeFingerprint({ step, recipe, engineVersion: '1', parameters: { size: 10 }, files: f });
    expect(a.fingerprint).toBe(b.fingerprint);
  });

  test('changed file CONTENT changes the fingerprint', async () => {
    const step = makeStep({ id: 's', taskId: 'chunk', inputPath: 'in' });
    const before = await computeFingerprint({
      step, recipe, engineVersion: '1', parameters: {}, files: [await fileFixture('a.txt', 'one')],
    });
    const after = await computeFingerprint({
      step, recipe, engineVersion: '1', parameters: {}, files: [await fileFixture('a.txt', 'two')],
    });
    expect(after.fingerprint).not.toBe(before.fingerprint);
  });

  test('changed parameters change the fingerprint', async () => {
    const step = makeStep({ id: 's', taskId: 'chunk', inputPath: 'in' });
    const f = [await fileFixture('a.txt', 'hello')];
    const a = await computeFingerprint({ step, recipe, engineVersion: '1', parameters: { size: 10 }, files: f });
    const b = await computeFingerprint({ step, recipe, engineVersion: '1', parameters: { size: 20 }, files: f });
    expect(a.fingerprint).not.toBe(b.fingerprint);
  });

  test('a changed engine version changes the fingerprint', async () => {
    const step = makeStep({ id: 's', taskId: 'chunk', inputPath: 'in' });
    const f = [await fileFixture('a.txt', 'hello')];
    const a = await computeFingerprint({ step, recipe, engineVersion: '1', parameters: {}, files: f });
    const b = await computeFingerprint({ step, recipe, engineVersion: '2', parameters: {}, files: f });
    expect(a.fingerprint).not.toBe(b.fingerprint);
  });

  test('RENAMING a step does NOT change the fingerprint', async () => {
    // A rename is cosmetic: invalidating every downstream result for it would
    // be a needless recompute.
    const f = [await fileFixture('a.txt', 'hello')];
    const a = await computeFingerprint({
      step: makeStep({ id: 's', name: 'First name', taskId: 'chunk', inputPath: 'in' }),
      recipe, engineVersion: '1', parameters: {}, files: f,
    });
    const b = await computeFingerprint({
      step: makeStep({ id: 's', name: 'Totally different name', taskId: 'chunk', inputPath: 'in' }),
      recipe, engineVersion: '1', parameters: {}, files: f,
    });
    expect(a.fingerprint).toBe(b.fingerprint);
  });

  test('include-glob ORDER does not change the fingerprint but its CONTENT does', async () => {
    const f = [await fileFixture('a.txt', 'hello')];
    const mk = (include: string[]) => makeStep({ id: 's', taskId: 'chunk', inputPath: 'in', include });
    const a = await computeFingerprint({ step: mk(['*.txt', '*.md']), recipe, engineVersion: '1', parameters: {}, files: f });
    const b = await computeFingerprint({ step: mk(['*.md', '*.txt']), recipe, engineVersion: '1', parameters: {}, files: f });
    const c = await computeFingerprint({ step: mk(['*.txt']), recipe, engineVersion: '1', parameters: {}, files: f });
    expect(a.fingerprint).toBe(b.fingerprint);
    expect(a.fingerprint).not.toBe(c.fingerprint);
  });
});
