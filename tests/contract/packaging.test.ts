import { describe, expect, test } from 'bun:test';
import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

/**
 * The published package is a product with its own failure modes, and they are
 * all silent: a source directory missing from `files` ships a package that
 * installs cleanly and then cannot start.
 *
 * `npm pack --dry-run` is the ground truth, but it is slow and needs a
 * network-free npm; these assertions cover the mistakes that actually happen.
 */

const ROOT = resolve(import.meta.dir, '../..');

async function manifest(): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')) as Record<string, unknown>;
}

describe('npm package', () => {
  test('the bin entry exists and is executable', async () => {
    const pkg = await manifest();
    const bin = (pkg.bin as Record<string, string | undefined>).laima;
    expect(bin).toBe('bin/laima.mjs');
    const info = await stat(join(ROOT, bin!));
    expect(info.isFile()).toBe(true);
    // Without the x bit, npm's symlink into .bin cannot be executed on POSIX.
    expect(info.mode & 0o111).toBeGreaterThan(0);
  });

  test('the launcher runs on plain Node, with no imports npm would not install', async () => {
    const source = await readFile(join(ROOT, 'bin/laima.mjs'), 'utf8');
    expect(source.startsWith('#!/usr/bin/env node')).toBe(true);
    // It runs BEFORE we know anything about the environment, so every import
    // must be a Node builtin. A bare specifier here would be a crash on a
    // machine where the dependency was skipped.
    for (const [, specifier] of source.matchAll(/from '([^']+)'/g)) {
      expect(specifier, `bin/laima.mjs imports ${specifier}`).toStartWith('node:');
    }
  });

  test('every source directory the CLI needs is in `files`', async () => {
    const pkg = await manifest();
    const files = pkg.files as string[];
    for (const needed of ['src/cli', 'src/core', 'src/contracts', 'bin/laima.mjs']) {
      expect(files, `files must include ${needed}`).toContain(needed);
    }
  });

  test('the GUI assets the ui command checks for are in `files`', async () => {
    const pkg = await manifest();
    const files = pkg.files as string[];
    // `laima ui` refuses with a specific error if any of these is absent, so a
    // tarball without them is an installable package with a broken subcommand.
    for (const asset of ['ui/index.html', 'ui/styles.css', 'ui/js/app.js', 'ui/js/neutralino.js', 'neutralino.config.json']) {
      expect(files, `files must include ${asset}`).toContain(asset);
    }
  });

  test('src/ui sources are NOT shipped — the built bundle is', async () => {
    const pkg = await manifest();
    const files = pkg.files as string[];
    expect(files).not.toContain('src/ui');
    expect(files).toContain('ui/js/app.js');
  });

  test('the package has no required runtime dependencies', async () => {
    const pkg = await manifest();
    // react/react-dom build the bundle at pack time; nothing is needed at run
    // time but Bun itself. An accidental `dependencies` entry would make every
    // CLI user install it.
    expect(pkg.dependencies ?? {}).toEqual({});
    expect(Object.keys(pkg.optionalDependencies as object)).toEqual(['@neutralinojs/neu']);
  });

  test('prepack builds the bundle, so `npm publish` cannot ship a stale one', async () => {
    const pkg = await manifest();
    const scripts = pkg.scripts as Record<string, string>;
    expect(scripts.prepack).toContain('build:ui');
  });

  test('scripts reference no binary that is no longer built', async () => {
    const pkg = await manifest();
    const scripts = pkg.scripts as Record<string, string>;
    // `build:cli` and the Neutralino app bundle were removed when npx became
    // the distribution channel; nothing may still invoke them.
    for (const [name, body] of Object.entries(scripts)) {
      expect(body, `script "${name}"`).not.toContain('build:cli');
      expect(body, `script "${name}"`).not.toContain('neu build');
    }
  });

  test('engines declares the Bun requirement the launcher enforces', async () => {
    const pkg = await manifest();
    expect((pkg.engines as Record<string, string>).bun).toBeDefined();
  });
});
