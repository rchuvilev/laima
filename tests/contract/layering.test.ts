import { describe, expect, test } from 'bun:test';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

/**
 * The import direction IS the architecture (ARCHITECTURE.md §1). Documented
 * layering rots silently; this fails the build instead.
 *
 * The rule that matters most: the GUI must reach the domain only by running
 * the real CLI. The moment `src/ui` can import `src/core`, nothing prevents it
 * from re-implementing selection or persistence, which is the single failure
 * the whole design exists to avoid.
 */

const SRC = resolve(import.meta.dir, '../../src');

async function sourceFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await sourceFiles(full));
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

async function importsOf(file: string): Promise<string[]> {
  const text = await readFile(file, 'utf8');
  return [...text.matchAll(/(?:from|import)\s+'([^']+)'/g)].map((m) => m[1]!);
}

/** Resolves a relative specifier to a path relative to src/. */
function targetLayer(file: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const abs = resolve(join(file, '..'), specifier);
  if (!abs.startsWith(SRC)) return 'OUTSIDE_SRC';
  return abs.slice(SRC.length + 1).split('/')[0] ?? null;
}

describe('layering', () => {
  test('src/ui imports contracts and nothing else from src', async () => {
    const offenders: string[] = [];
    for (const file of await sourceFiles(join(SRC, 'ui'))) {
      for (const specifier of await importsOf(file)) {
        const layer = targetLayer(file, specifier);
        if (layer === null || layer === 'ui') continue;
        if (layer !== 'contracts') {
          offenders.push(`${file.slice(SRC.length + 1)} -> ${specifier}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  test('src/contracts imports nothing from core or cli', async () => {
    const offenders: string[] = [];
    for (const file of await sourceFiles(join(SRC, 'contracts'))) {
      for (const specifier of await importsOf(file)) {
        const layer = targetLayer(file, specifier);
        if (layer !== null && layer !== 'contracts') {
          offenders.push(`${file.slice(SRC.length + 1)} -> ${specifier}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  test('src/core never imports src/cli', async () => {
    const offenders: string[] = [];
    for (const file of await sourceFiles(join(SRC, 'core'))) {
      for (const specifier of await importsOf(file)) {
        if (targetLayer(file, specifier) === 'cli') {
          offenders.push(`${file.slice(SRC.length + 1)} -> ${specifier}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  test('the GUI never builds a command string from user data', async () => {
    // `shellJoin` is allowed to exist (it quotes the trusted launcher and
    // renders the copyable command), but spawnProcess must be reached from
    // exactly one file, so there is one place to audit.
    const spawners: string[] = [];
    for (const file of await sourceFiles(join(SRC, 'ui'))) {
      const text = await readFile(file, 'utf8');
      if (text.includes('spawnProcess(')) spawners.push(file.slice(SRC.length + 1));
    }
    expect(spawners).toEqual(['ui/shared/cli/client.ts']);
  });

  // Positive control: the check must be able to fail.
  test('positive control — a core import from ui would be caught', () => {
    const fake = join(SRC, 'ui/app/App.tsx');
    expect(targetLayer(fake, '../../core/run/runner.ts')).toBe('core');
    expect(targetLayer(fake, '../../contracts/types.ts')).toBe('contracts');
  });
});
