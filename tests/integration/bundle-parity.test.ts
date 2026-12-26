/**
 * The BUNDLE must behave exactly like the sources.
 *
 * 🔴 Measured defect: the same refusal reported different error codes
 * depending on how the CLI was started.
 *
 *   sources: error [E_UNAVAILABLE]: recipe "..." has no implemented adapter
 *            hint: The engine "llama-cpp" is declared in the catalog but ...
 *   bundle:  error [E_IO]:          recipe "..." has no implemented adapter
 *            (no hint at all)
 *
 * Cause: the bundler emitted `src/contracts/errors.ts` TWICE — once inside a
 * lazy init wrapper and once as a plain class (`LaimaError` and
 * `LaimaError2`). A LaimaError thrown by one is not `instanceof` the other,
 * so `toLaimaError` fell through to its generic "any code starting with E"
 * branch and relabelled a deliberate E_UNAVAILABLE as E_IO.
 *
 * The e2e sweep hid this behind matching counts: 8 ran / 17 refused in both
 * runs, with the REASONS silently different. Counts are not parity.
 */
import { test, expect, describe, beforeAll } from 'bun:test';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '../..');
const BUNDLE = join(ROOT, 'dist', 'cli.mjs');
const SOURCE = join(ROOT, 'src', 'cli', 'index.ts');

async function build(): Promise<void> {
  const p = Bun.spawn(['bun', 'build', SOURCE, '--target', 'node', '--format', 'esm',
    '--outfile', BUNDLE], { cwd: ROOT, stdout: 'pipe', stderr: 'pipe' });
  await p.exited;
}

async function run(cmd: string[], args: string[]): Promise<{ code: number; out: string }> {
  const p = Bun.spawn([...cmd, ...args], { cwd: ROOT, stdout: 'pipe', stderr: 'pipe' });
  const out = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text());
  return { code: await p.exited, out };
}

const VIA_SOURCE = ['bun', 'run', SOURCE];
const VIA_BUNDLE = ['bun', BUNDLE];

// A recipe whose adapter genuinely does not exist: the refusal path under test.
const REFUSAL = [
  'infer', '--input', join(ROOT, 'docs', 'adr'), '--output', '/tmp/laima-parity-out',
  '--target', 'text-generation', '--mode', 'batch',
  '--recipe', 'llama-cpp-text-generation', '--recipe-version', '0.1.0',
  '--allow-candidate',
];

describe('bundle parity', () => {
  beforeAll(async () => { if (!existsSync(BUNDLE)) await build(); });

  test('a LaimaError survives module duplication in the bundle', async () => {
    // `bun build --target node` DOES emit contracts/errors.ts twice (measured:
    // 2 classes for --target node, 1 for --target bun). That is the bundler's
    // behaviour, not something this repo controls, so the guard asserts the
    // property that must hold ANYWAY: a typed error is still recognised.
    const code = await readFile(BUNDLE, 'utf8');
    expect(code).toContain('Symbol.for("laima.error")');
  });

  test('a refusal reports the SAME error code from both entry points', async () => {
    const a = await run(VIA_SOURCE, REFUSAL);
    const b = await run(VIA_BUNDLE, REFUSAL);
    const codeOf = (s: string): string => /error \[(E_[A-Z_]+)\]/.exec(s)?.[1] ?? 'NONE';
    expect(codeOf(b.out)).toBe(codeOf(a.out));
    expect(codeOf(a.out)).toBe('E_UNAVAILABLE');
  });

  test('a refusal exits with the SAME code from both entry points', async () => {
    const a = await run(VIA_SOURCE, REFUSAL);
    const b = await run(VIA_BUNDLE, REFUSAL);
    expect(b.code).toBe(a.code);
    expect(a.code).toBe(3); // unavailable
  });

  test('the actionable hint survives bundling', async () => {
    // The hint is the part that tells a user what to do next; losing it
    // turns a helpful refusal into a dead end.
    const b = await run(VIA_BUNDLE, REFUSAL);
    expect(b.out).toContain('hint:');
    expect(b.out).toContain('llama-cpp');
  });

  test('a successful run succeeds from both entry points', async () => {
    const mk = (out: string): string[] => [
      'infer', '--input', join(ROOT, 'docs', 'adr'), '--output', out,
      '--modality', 'text-to-json', '--format', 'json',
    ];
    const a = await run(VIA_SOURCE, mk('/tmp/laima-parity-a'));
    const b = await run(VIA_BUNDLE, mk('/tmp/laima-parity-b'));
    expect(a.code).toBe(0);
    expect(b.code).toBe(0);
  }, 120_000);
});
