/**
 * Running a transformation by MODALITY ("format to format"), not by task id.
 *
 * `--target <taskId>` requires knowing the catalog. The user-facing promise is
 * "any modality, from format to format, with a prompt", so `infer` must accept
 * `--from`/`--to` (or a single `--modality text-to-text`) and resolve the task
 * itself — and when it cannot, say exactly why rather than guessing.
 */
import { test, expect, describe } from 'bun:test';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CLI = join(import.meta.dir, '../../src/cli/index.ts');

async function run(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const p = Bun.spawn(['bun', 'run', CLI, ...args], { stdout: 'pipe', stderr: 'pipe' });
  const stdout = await new Response(p.stdout).text();
  const stderr = await new Response(p.stderr).text();
  const code = await p.exited;
  return { code, stdout, stderr };
}

async function fixture(): Promise<{ input: string; output: string }> {
  const root = await mkdtemp(join(tmpdir(), 'laima-modality-'));
  const input = join(root, 'in');
  const output = join(root, 'out');
  await mkdir(input, { recursive: true });
  await writeFile(join(input, 'a.txt'), 'The quick brown fox. '.repeat(40));
  return { input, output };
}

describe('infer by modality', () => {
  test('--modality resolves a task and runs it without --target', async () => {
    // text-to-json/chunk is the transformation that is verified in `batch` on
    // this machine; text-to-text only has an `aggregate` builtin (merge) and
    // a llama-cpp candidate, so it is NOT a valid "does it run" probe.
    const { input, output } = await fixture();
    const r = await run([
      'infer', '--input', input, '--output', output,
      '--modality', 'text-to-json', '--format', 'json',
    ]);
    expect(r.code).toBe(0);
  });

  test('--from/--to is exactly equivalent to the joined --modality form', async () => {
    const { input, output } = await fixture();
    const pair = await run([
      'infer', '--input', input, '--output', output,
      '--from', 'text', '--to', 'json', '--format', 'json',
    ]);
    expect(pair.code).toBe(0);
    const joined = await run([
      'infer', '--input', input, '--output', output,
      '--modality', 'text-to-json', '--format', 'json',
    ]);
    // Equivalence is asserted on the RESOLVED task, not merely on exit code:
    // two different tasks could both exit 0 and hide a divergence.
    const a = (JSON.parse(pair.stdout) as { data: { taskId: string } }).data.taskId;
    const b = (JSON.parse(joined.stdout) as { data: { taskId: string } }).data.taskId;
    expect(a).toBe(b);
  });

  test('--from without --to is refused instead of guessing the other half', async () => {
    const { input, output } = await fixture();
    const r = await run(['infer', '--input', input, '--output', output, '--from', 'text']);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('--from');
  });

  test('a modality whose only recipe needs another mode names that mode', async () => {
    // text-to-text in batch: merge is aggregate-only, llama-cpp is absent.
    // The error must be actionable rather than a bare "no recipe".
    const { input, output } = await fixture();
    const r = await run([
      'infer', '--input', input, '--output', output, '--modality', 'text-to-text',
    ]);
    expect(r.code).toBe(3);
    expect(r.stderr).toMatch(/aggregate|memory|llama/i);
  });

  test('an unknown modality is refused with the list of known ones', async () => {
    const { input, output } = await fixture();
    const r = await run([
      'infer', '--input', input, '--output', output, '--modality', 'text-to-hologram',
    ]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('text-to-hologram');
    // The error must be actionable: it names at least one real modality.
    expect(r.stderr).toContain('text-to-text');
  });

  test('a declared-but-unrunnable modality reports WHY, with exit 3 not a crash', async () => {
    // text-to-video is in the catalog with zero recipes. It must be refused as
    // unavailable (3), never reported as success and never a stack trace.
    const { input, output } = await fixture();
    const r = await run([
      'infer', '--input', input, '--output', output, '--modality', 'text-to-video',
    ]);
    expect(r.code).toBe(3);
    expect(r.stderr).not.toContain('at Object.');
  });

  test('--modality and --target together are refused rather than silently ranked', async () => {
    const { input, output } = await fixture();
    const r = await run([
      'infer', '--input', input, '--output', output,
      '--modality', 'text-to-text', '--target', 'chunk',
    ]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('E_INVALID_ARGUMENT');
  });

  test('neither --target nor --modality is refused with a hint', async () => {
    const { input, output } = await fixture();
    const r = await run(['infer', '--input', input, '--output', output]);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/--modality|--target/);
  });
});

describe('modality list surfaces runnability', () => {
  test('--runnable only lists modalities that have a verified recipe here', async () => {
    const all = await run(['modality', 'list', '--format', 'json']);
    const only = await run(['modality', 'list', '--runnable', '--format', 'json']);
    expect(all.code).toBe(0);
    expect(only.code).toBe(0);
    const a = (JSON.parse(all.stdout) as { data: { modalities: unknown[] } }).data.modalities;
    const b = (JSON.parse(only.stdout) as { data: { modalities: unknown[] } }).data.modalities;
    // Positive control: the filter must ADD nothing and REMOVE something.
    expect(b.length).toBeGreaterThan(0);
    expect(b.length).toBeLessThan(a.length);
  });
});
