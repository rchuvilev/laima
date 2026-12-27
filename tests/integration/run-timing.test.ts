/**
 * Every run records how long it took.
 *
 * Adopted from ml-studio's profiler discipline — not its code, which is bound
 * to its own graph type, but its rule: a tool that reports performance must
 * MEASURE it. Until now every timing in this repository's recipe notes came
 * from a human with a stopwatch, which is exactly the kind of number that
 * goes stale without anyone noticing.
 */
import { test, expect, describe } from 'bun:test';
import { mkdtemp, mkdir, writeFile, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CLI = join(import.meta.dir, '../../src/cli/index.ts');

async function run(args: string[]): Promise<{ code: number; out: string }> {
  const p = Bun.spawn(['bun', 'run', CLI, ...args], { stdout: 'pipe', stderr: 'pipe' });
  const out = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text());
  return { code: await p.exited, out };
}

async function project(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'laima-timing-'));
  await mkdir(join(root, 'src'), { recursive: true });
  await writeFile(join(root, 'src/a.txt'), 'content for chunking '.repeat(20));
  await run(['project', 'create', '--project', root, '--name', 'T', '--id', 't']);
  await run(['step', 'add', '--project', root, '--id', 'c', '--task', 'chunk',
    '--input', 'src', '--output', 'out',
    '--recipe', 'builtin-chunk-text', '--recipe-version', '1.0.0']);
  return root;
}

describe('run timing', () => {
  test('a finished run carries a positive durationMs', async () => {
    const root = await project();
    await run(['run', '--project', root]);
    const runsDir = join(root, '.laima', 'runs');
    const ids = await readdir(runsDir);
    expect(ids.length).toBeGreaterThan(0);
    const rec = JSON.parse(await readFile(join(runsDir, ids[0]!, 'run.json'), 'utf8')) as {
      state: string; durationMs?: number; startedAt: string; finishedAt?: string;
    };
    expect(rec.state).toBe('succeeded');
    expect(rec.durationMs).toBeGreaterThan(0);
    // It must be DERIVED from the timestamps, not invented: allow a little
    // slack for the write itself but reject a number that disagrees.
    const span = Date.parse(rec.finishedAt!) - Date.parse(rec.startedAt);
    expect(Math.abs(rec.durationMs! - span)).toBeLessThan(2000);
  }, 180_000);

  test('run history shows the duration instead of leaving it to guesswork', async () => {
    const root = await project();
    await run(['run', '--project', root]);
    const r = await run(['run', 'history', '--project', root]);
    expect(r.out).toContain('TOOK');
    // ms / s / m-s — never an empty cell for a run that finished.
    expect(r.out).toMatch(/\d+(ms|\.\d+s|m\d+s)/);
  }, 180_000);
});
