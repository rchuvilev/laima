import { describe, expect, test, beforeEach, afterEach } from 'bun:test';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../../src/cli/index.ts';
import { EXIT, ERROR_EXIT_MAP, ERROR_CODES } from '../../src/contracts/types.ts';
import { LaimaError } from '../../src/contracts/errors.ts';

/** Captures stdout and stderr separately so the stream separation can be asserted. */
async function run(argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  const code = await main(argv, { stdout: (s) => { stdout += s; }, stderr: (s) => { stderr += s; } });
  return { code, stdout, stderr };
}

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'laima-cli-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('exit codes (ARCHITECTURE §4)', () => {
  test('every error code maps to a documented exit code', () => {
    const allowed = new Set<number>(Object.values(EXIT));
    for (const code of ERROR_CODES) {
      expect(allowed.has(ERROR_EXIT_MAP[code]), `${code} -> ${ERROR_EXIT_MAP[code]}`).toBe(true);
    }
  });

  test('success is 0', async () => {
    expect((await run(['--version'])).code).toBe(EXIT.SUCCESS);
  });

  test('an unknown command exits 2', async () => {
    expect((await run(['nonsense'])).code).toBe(EXIT.INVALID_ARGUMENTS);
  });

  test('an unknown flag exits 2', async () => {
    expect((await run(['task', 'list', '--nope'])).code).toBe(EXIT.INVALID_ARGUMENTS);
  });

  test('a missing required flag exits 2', async () => {
    expect((await run(['project', 'inspect'])).code).toBe(EXIT.INVALID_ARGUMENTS);
  });

  test('a missing project exits 3 (unavailable)', async () => {
    expect((await run(['project', 'inspect', '--project', join(dir, 'nope')])).code).toBe(EXIT.UNAVAILABLE);
  });

  test('LaimaError exposes the mapped exit code', () => {
    expect(new LaimaError('E_CONFLICT', 'x').exitCode).toBe(EXIT.CONFLICT);
    expect(new LaimaError('E_CANCELLED', 'x').exitCode).toBe(EXIT.CANCELLED);
  });
});

describe('--format json envelope (C02)', () => {
  test('a success produces exactly one parseable envelope', async () => {
    const { stdout, code } = await run(['task', 'list', '--format', 'json']);
    expect(code).toBe(0);
    const parsed = JSON.parse(stdout);
    expect(parsed.ok).toBe(true);
    expect(parsed.command).toBe('task list');
    expect(Array.isArray(parsed.data.tasks)).toBe(true);
  });

  test('stdout is a SINGLE JSON document, not concatenated objects', async () => {
    const { stdout } = await run(['task', 'list', '--format', 'json']);
    expect(() => JSON.parse(stdout)).not.toThrow();
    expect(stdout.trimEnd().endsWith('}')).toBe(true);
  });

  test('a failure produces an error envelope with a stable code', async () => {
    const { stdout, code } = await run(['project', 'inspect', '--project', join(dir, 'nope'), '--format', 'json']);
    const parsed = JSON.parse(stdout);
    expect(parsed.ok).toBe(false);
    expect(parsed.error.code).toBe('E_NOT_FOUND');
    expect(typeof parsed.error.retryable).toBe('boolean');
    expect(code).toBe(ERROR_EXIT_MAP.E_NOT_FOUND);
  });

  test('an unknown --format is itself an argument error', async () => {
    expect((await run(['task', 'list', '--format', 'yaml'])).code).toBe(EXIT.INVALID_ARGUMENTS);
  });
});

describe('stream separation', () => {
  test('machine formats keep human chatter off stdout', async () => {
    const { stdout } = await run(['task', 'list', '--format', 'json']);
    // Anything non-JSON on stdout would break a caller piping into jq.
    expect(() => JSON.parse(stdout)).not.toThrow();
  });

  test('no ANSI escape sequences in machine output', async () => {
    const { stdout } = await run(['task', 'list', '--format', 'json']);
    expect(/\u001b\[/.test(stdout)).toBe(false);
  });

  test('text format writes the result to stdout', async () => {
    const { stdout } = await run(['task', 'list']);
    expect(stdout.length).toBeGreaterThan(0);
  });
});

describe('help and discoverability', () => {
  test('--help exits 0 and lists commands', async () => {
    const { code, stdout } = await run(['--help']);
    expect(code).toBe(0);
    expect(stdout).toContain('project create');
    expect(stdout).toContain('Exit codes:');
  });

  test('per-command help documents the flags', async () => {
    const { code, stdout } = await run(['step', 'add', '--help']);
    expect(code).toBe(0);
    expect(stdout).toContain('--task');
    expect(stdout).toContain('--from-step');
  });

  test('bare invocation exits 2 and still prints usage', async () => {
    const { code, stdout } = await run([]);
    expect(code).toBe(EXIT.INVALID_ARGUMENTS);
    expect(stdout).toContain('Commands:');
  });
});

describe('non-interactive behaviour (C03)', () => {
  test('a run needing an unavailable engine never prompts, it errors', async () => {
    await run(['project', 'create', '--project', dir, '--name', 'T', '--id', 'tproj']);
    await mkdir(join(dir, 'in'), { recursive: true });
    await writeFile(join(dir, 'in', 'a.txt'), 'hello');
    await run(['step', 'add', '--project', dir, '--id', 's', '--task', 'speech-recognition',
      '--input', 'in', '--recipe', 'whisper-cpp-base', '--recipe-version', '0.1.0']);
    const { code, stdout } = await run(['run', '--project', dir, '--non-interactive', '--format', 'json']);
    expect(code).not.toBe(0);
    const parsed = JSON.parse(stdout);
    expect(parsed.ok).toBe(false);
    // It must say WHY, with an actionable hint, not just fail.
    expect(typeof parsed.error.hint).toBe('string');
    expect(parsed.error.hint.length).toBeGreaterThan(0);
  });
});

describe('candidate recipes are not runnable by default (M09)', () => {
  test('a candidate recipe refuses to run and explains itself', async () => {
    await run(['project', 'create', '--project', dir, '--name', 'T', '--id', 'tproj']);
    await mkdir(join(dir, 'in'), { recursive: true });
    await writeFile(join(dir, 'in', 'a.txt'), 'hello');
    await run(['step', 'add', '--project', dir, '--id', 's', '--task', 'text-generation',
      '--input', 'in', '--recipe', 'llama-cpp-text-generation', '--recipe-version', '0.1.0']);
    const { stdout, code } = await run(['run', '--project', dir, '--format', 'json']);
    expect(code).not.toBe(0);
    const parsed = JSON.parse(stdout);
    expect(parsed.ok).toBe(false);
    const blob = JSON.stringify(parsed).toLowerCase();
    expect(blob.includes('candidate') || blob.includes('not available') || blob.includes('unavailable')).toBe(true);
  });
});

describe('system and doctor report honestly', () => {
  test('system info marks unmeasurable values as unknown rather than zero', async () => {
    const { stdout, code } = await run(['system', 'info', '--format', 'json']);
    expect(code).toBe(0);
    const d = JSON.parse(stdout).data;
    expect(Array.isArray(d.unknown)).toBe(true);
    for (const key of ['totalMemoryBytes', 'availableMemoryBytes', 'diskFreeBytes', 'cpuCores']) {
      if (d[key] === null) expect(d.unknown).toContain(key);
      else expect(d[key]).toBeGreaterThan(0);   // never a placeholder zero
    }
  });

  test('doctor reports counts and never claims more runnable than verified', async () => {
    const { stdout, code } = await run(['doctor', '--format', 'json']);
    expect(code).toBe(0);
    const d = JSON.parse(stdout).data;
    expect(d.counts.runnable).toBeLessThanOrEqual(d.counts.verified);
    expect(d.counts.verified).toBeLessThanOrEqual(d.counts.recipes);
  });
});

describe('model plan-install refuses to fabricate a plan (M07)', () => {
  test('it errors with an explanation instead of inventing URLs', async () => {
    const { stdout, code } = await run(['model', 'plan-install', '--recipe', 'whisper-cpp-base', '--format', 'json']);
    expect(code).toBe(EXIT.UNAVAILABLE);
    const parsed = JSON.parse(stdout);
    expect(parsed.ok).toBe(false);
    expect(parsed.error.hint).toContain('refuses to fabricate');
  });
});
