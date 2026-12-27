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
    // .cjs, not .mjs: the launcher is CommonJS so it can `require` cheaply
    // and set an env marker BEFORE importing the ESM bundle.
    expect(bin).toBe('bin/laima.cjs');
    const info = await stat(join(ROOT, bin!));
    expect(info.isFile()).toBe(true);
    // Without the x bit, npm's symlink into .bin cannot be executed on POSIX.
    expect(info.mode & 0o111).toBeGreaterThan(0);
  });

  test('the launcher runs on plain Node, with no imports npm would not install', async () => {
    const source = await readFile(join(ROOT, 'bin/laima.cjs'), 'utf8');
    expect(source.startsWith('#!/usr/bin/env node')).toBe(true);
    // It runs BEFORE we know anything about the environment, so every require
    // must be a Node builtin. A bare specifier here would crash on a machine
    // where the dependency was skipped.
    for (const [, specifier] of source.matchAll(/require\('([^']+)'\)/g)) {
      expect(specifier, `bin/laima.cjs requires ${specifier}`).toStartWith('node:');
    }
  });

  test('every source directory the CLI needs is in `files`', async () => {
    const pkg = await manifest();
    const files = pkg.files as string[];
    // The package ships a BUNDLE now, not the TypeScript tree: plain node
    // cannot execute .ts at all, so shipping src/ would be dead weight for
    // every npx user. dist/ + bin/ is what actually runs.
    for (const needed of ['bin/', 'dist/']) {
      expect(files, `files must include ${needed}`).toContain(needed);
    }
    expect(files).not.toContain('src/cli');
  });

  test('skills/ is shipped — an agent without them answers worse, silently', async () => {
    // 🔴 They were NOT shipped: `npm pack --dry-run` listed 0 skill files
    // while every agent recipe's notes pointed at one. Nothing fails when a
    // skill is missing; the artifact is just worse, which is the hardest
    // kind of defect to notice from the outside.
    const pkg = await manifest();
    expect(pkg.files as string[]).toContain('skills/');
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
    // react/react-dom build the GUI bundle at pack time; nothing is needed at
    // run time but node itself. An accidental `dependencies` entry would make
    // every CLI user install it.
    expect(pkg.dependencies ?? {}).toEqual({});
    expect(Object.keys(pkg.optionalDependencies as object)).toEqual(['@neutralinojs/neu']);
  });

  test('prepack builds the bundle, so `npm publish` cannot ship a stale one', async () => {
    const pkg = await manifest();
    const scripts = pkg.scripts as Record<string, string>;
    expect(scripts.prepack).toContain('build:ui');
    // The CLI bundle too: publishing without it leaves the launcher with
    // nothing to run on a machine that has no bun.
    expect(scripts.prepack).toContain('npm run build');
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

  test('engines declares node, because the bundle runs without bun', async () => {
    const pkg = await manifest();
    const engines = pkg.engines as Record<string, string>;
    // MEASURED with bun removed from PATH: --version, modality/task/engine/
    // recipe list, system info, doctor and a real `infer` that writes
    // artifacts all succeed on plain node via dist/cli.mjs. Declaring bun as
    // a hard engine requirement would refuse installs that demonstrably work.
    expect(engines.node).toBeDefined();
    expect(engines.bun).toBeUndefined();
  });
});

describe('version consistency', () => {
  test('the CLI VERSION matches package.json', async () => {
    // The first publish shipped 1.0.0 and printed "laima 0.1.0".
    const pkg = await manifest();
    const src = await readFile(join(ROOT, 'src/cli/index.ts'), 'utf8');
    const m = /export const VERSION = '([^']+)'/.exec(src);
    expect(m, 'VERSION constant not found').not.toBeNull();
    expect(m![1]).toBe(pkg.version as string);
  });
});
