/**
 * `npx laima` must work for a user who does NOT have bun installed.
 *
 * The bin entry pointed at `src/cli/index.ts` with a `#!/usr/bin/env bun`
 * shebang. Inside this repo that works because bun is on PATH, which is
 * exactly the kind of false pass that hides the defect: plain node cannot
 * execute a .ts file at all (ERR_UNKNOWN_FILE_EXTENSION).
 */
import { test, expect, describe } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '../..');

async function node(args: string[]): Promise<{ code: number; out: string }> {
  const p = Bun.spawn(['node', ...args], {
    stdout: 'pipe', stderr: 'pipe',
    // Hide bun from PATH so a bun fallback cannot mask a node failure.
    env: { ...process.env, PATH: '/usr/bin:/bin:/usr/local/bin' },
  });
  const out = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text());
  return { code: await p.exited, out };
}

describe('npx entrypoint', () => {
  test('the package bin is a .js file node can execute', async () => {
    const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')) as {
      bin: Record<string, string>;
    };
    const binPath = Object.values(pkg.bin)[0]!;
    expect(binPath).toMatch(/\.(c?js)$/);
  });

  test('the launcher PRINTS something: silence with exit 0 is the bug', async () => {
    // 🔴 Regression guard. The bundle gated its entry on `import.meta.main`,
    // which is FALSE under a dynamic import from the launcher, so `npx laima
    // --version` produced NO output and exited 0. An empty successful run is
    // indistinguishable from a working CLI in CI, which is why output —
    // not just the exit code — is asserted here.
    const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')) as {
      bin: Record<string, string>;
    };
    const binPath = join(ROOT, Object.values(pkg.bin)[0]!);
    const r = await node([binPath, '--version']);
    expect(r.out.trim().length).toBeGreaterThan(0);
  });

  test('plain node runs the bin and prints the version', async () => {
    const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')) as {
      bin: Record<string, string>; version: string;
    };
    const binPath = join(ROOT, Object.values(pkg.bin)[0]!);
    const r = await node([binPath, '--version']);
    expect(r.code).toBe(0);
    expect(r.out).toContain(pkg.version);
  });

  test('plain node runs a real command, not just --version', async () => {
    const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')) as {
      bin: Record<string, string>;
    };
    const binPath = join(ROOT, Object.values(pkg.bin)[0]!);
    const r = await node([binPath, 'modality', 'list']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('text-to-text');
  });

  test('works when invoked through a SYMLINK, as npm installs bins', async () => {
    // 🔴 npm links the bin into node_modules/.bin, so process.argv[1] is the
    // LINK path. An entry-point check matching the real file name passed
    // every local test and then printed nothing from a real install.
    const { symlink, mkdtemp } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')) as {
      bin: Record<string, string>;
    };
    const target = join(ROOT, Object.values(pkg.bin)[0]!);
    const dir = await mkdtemp(join(tmpdir(), 'laima-link-'));
    const link = join(dir, 'laima');
    await symlink(target, link);
    const r = await node([link, '--version']);
    expect(r.code).toBe(0);
    expect(r.out.trim().length).toBeGreaterThan(0);
  });

  test('package files[] ships the launcher and the built CLI', async () => {
    const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')) as {
      files?: string[];
    };
    expect(pkg.files).toBeDefined();
    // Without files[] npm would publish node_modules-sized junk or miss dist.
    expect(pkg.files!.some((f) => f.includes('bin') || f.includes('dist'))).toBe(true);
  });

  test('the published name is not the unrelated existing "laima" package', async () => {
    const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')) as { name: string };
    // npm "laima" v1.1.0 is a date library by someone else. Publishing under
    // that name is impossible; the package must declare a free name.
    expect(pkg.name).not.toBe('laima');
  });
});
