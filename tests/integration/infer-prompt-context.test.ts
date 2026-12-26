/**
 * `laima infer` must accept a prompt and extra context folders.
 *
 * The Step schema has carried `input.instructions` and `input.roles` since v1,
 * and `step add --instructions` writes them, but `infer` silently dropped both.
 * A prompt that is accepted and ignored is worse than one that is refused, so
 * these tests assert the values actually reach the saved step and the
 * fingerprint, not merely that the flags parse.
 */
import { test, expect, describe } from 'bun:test';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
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

async function fixture(): Promise<{ input: string; output: string; ctx: string }> {
  const root = await mkdtemp(join(tmpdir(), 'laima-prompt-'));
  const input = join(root, 'in');
  const output = join(root, 'out');
  const ctx = join(root, 'ctx');
  await mkdir(input, { recursive: true });
  await mkdir(ctx, { recursive: true });
  await writeFile(join(input, 'a.txt'), 'The quick brown fox jumps over the lazy dog. '.repeat(20));
  await writeFile(join(ctx, 'glossary.txt'), 'fox = vulpes');
  return { input, output, ctx };
}

describe('infer --prompt', () => {
  test('the prompt reaches the step that is actually executed', async () => {
    const { input, output } = await fixture();
    const r = await run([
      'infer', '--input', input, '--output', output,
      '--target', 'chunk', '--prompt', 'SENTINEL-PROMPT-7731',
      '--format', 'json',
    ]);
    expect(r.code).toBe(0);

    // The run record is the evidence: it is written from the executed step.
    const payload = JSON.parse(r.stdout) as { data?: { runId?: string; projectRoot?: string } };
    const projectRoot = payload.data?.projectRoot;
    expect(projectRoot).toBeTruthy();

    const project = JSON.parse(await readFile(join(projectRoot!, 'project.json'), 'utf8')) as {
      steps: { input: { instructions?: string } }[];
    };
    expect(project.steps[0]!.input.instructions).toBe('SENTINEL-PROMPT-7731');
  });

  test('a prompt changes the fingerprint, so a cached run is not reused', async () => {
    const { input, output } = await fixture();
    const base = ['infer', '--input', input, '--output', output, '--target', 'chunk', '--format', 'json'];
    const a = await run(base);
    const b = await run([...base, '--prompt', 'different instructions']);
    expect(a.code).toBe(0);
    expect(b.code).toBe(0);
    const fa = (JSON.parse(a.stdout) as { data?: { fingerprint?: string } }).data?.fingerprint;
    const fb = (JSON.parse(b.stdout) as { data?: { fingerprint?: string } }).data?.fingerprint;
    expect(fa).toBeTruthy();
    expect(fb).toBeTruthy();
    expect(fa).not.toBe(fb);
  });

  test('--prompt-file is read from disk and is mutually exclusive with --prompt', async () => {
    const { input, output, ctx } = await fixture();
    const pf = join(ctx, 'prompt.txt');
    await writeFile(pf, 'PROMPT-FROM-FILE-4412');

    const ok = await run([
      'infer', '--input', input, '--output', output,
      '--target', 'chunk', '--prompt-file', pf, '--format', 'json',
    ]);
    expect(ok.code).toBe(0);
    const projectRoot = (JSON.parse(ok.stdout) as { data?: { projectRoot?: string } }).data?.projectRoot;
    const project = JSON.parse(await readFile(join(projectRoot!, 'project.json'), 'utf8')) as {
      steps: { input: { instructions?: string } }[];
    };
    expect(project.steps[0]!.input.instructions).toBe('PROMPT-FROM-FILE-4412');

    const clash = await run([
      'infer', '--input', input, '--output', output,
      '--target', 'chunk', '--prompt', 'x', '--prompt-file', pf,
    ]);
    expect(clash.code).toBe(2);
    expect(clash.stderr).toContain('E_INVALID_ARGUMENT');
  });
});

describe('infer --context', () => {
  test('a context directory is recorded as a reference role on the step', async () => {
    const { input, output, ctx } = await fixture();
    const r = await run([
      'infer', '--input', input, '--output', output,
      '--target', 'chunk', '--context', ctx, '--format', 'json',
    ]);
    expect(r.code).toBe(0);
    const projectRoot = (JSON.parse(r.stdout) as { data?: { projectRoot?: string } }).data?.projectRoot;
    const project = JSON.parse(await readFile(join(projectRoot!, 'project.json'), 'utf8')) as {
      steps: { input: { context?: string[] } }[];
    };
    expect(project.steps[0]!.input.context).toEqual([ctx]);
  });

  test('a missing context directory fails loudly instead of being ignored', async () => {
    const { input, output } = await fixture();
    const r = await run([
      'infer', '--input', input, '--output', output,
      '--target', 'chunk', '--context', '/nonexistent/ctx-9912',
    ]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('/nonexistent/ctx-9912');
  });

  test('context files are NOT treated as inputs to transform', async () => {
    // Control: without --context the output exists; with it, the context file
    // must not appear as a processed input (it informs, it is not transformed).
    const { input, output, ctx } = await fixture();
    const r = await run([
      'infer', '--input', input, '--output', output,
      '--target', 'chunk', '--context', ctx, '--format', 'json',
    ]);
    expect(r.code).toBe(0);
    const data = (JSON.parse(r.stdout) as { data?: { inputFileCount?: number } }).data;
    expect(data?.inputFileCount).toBe(1);
  });
});
