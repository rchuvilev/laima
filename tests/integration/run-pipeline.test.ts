import { describe, expect, test, beforeEach, afterEach } from 'bun:test';
import { mkdtemp, rm, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, saveProject, addStep, loadProject } from '../../src/core/project/store.ts';
import { makeStep } from '../../src/core/project/step-factory.ts';
import { runStep } from '../../src/core/run/runner.ts';
import { runWorkflow, reportStaleness } from '../../src/core/run/workflow.ts';
import { listRuns, latestSuccessfulRun, recoverInterruptedRuns, writeRun } from '../../src/core/run/store.ts';
import { scanContext } from '../../src/core/context/scanner.ts';
import { LaimaError } from '../../src/contracts/errors.ts';
import type { Project, Step } from '../../src/contracts/types.ts';
import type { ProjectLayout } from '../../src/core/paths.ts';

/**
 * THIS FILE IS THE QUALIFICATION EVIDENCE referenced by the `verified`
 * status of every builtin recipe in src/core/catalog/recipes.ts. It runs the
 * real runner against the real filesystem and asserts on actual output files.
 * No adapter is mocked.
 */

let dir: string;
let project: Project;
let layout: ProjectLayout;

async function seed(files: Record<string, string>): Promise<void> {
  await mkdir(join(dir, 'context/source'), { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    const abs = join(dir, 'context/source', name);
    await mkdir(join(abs, '..'), { recursive: true });
    await writeFile(abs, content);
  }
}

async function addAndSave(step: Step): Promise<void> {
  const loaded = await loadProject(dir);
  project = await saveProject(layout, addStep(loaded.project, step), loaded.project.revision);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'laima-int-'));
  const created = await createProject(dir, 'itest', 'Integration');
  project = created.project;
  layout = created.layout;
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('builtin chunk recipe produces real files', () => {
  test('one chunk manifest per input, with correct overlap arithmetic', async () => {
    await seed({ 'a.txt': 'x'.repeat(250), 'b.txt': 'y'.repeat(50) });
    await addAndSave(makeStep({
      id: 'chunk', taskId: 'chunk', inputPath: 'context/source',
      outputDirectory: 'out/chunk', recipeId: 'builtin-chunk-text', recipeVersion: '1.0.0',
      parameters: { size: 100, overlap: 20 },
    }));

    const loaded = await loadProject(dir);
    const result = await runStep({ project: loaded.project, layout, step: loaded.project.steps[0]! });

    expect(result.run.state).toBe('succeeded');
    expect(result.run.outputs.length).toBe(2);

    const outDir = join(dir, 'out/chunk', result.run.id);
    const produced = (await readdir(outDir)).filter((f) => f.endsWith('.chunks.json')).sort();
    expect(produced).toEqual(['a.chunks.json', 'b.chunks.json']);

    const a = JSON.parse(await readFile(join(outDir, 'a.chunks.json'), 'utf8'));
    // 250 chars, size 100, overlap 20 => spans [0,100] [80,180] [160,250].
    // The third span is clamped to the end of the text, so the answer is 3,
    // not ceil(250/80)=4: the loop stops as soon as a span reaches the end.
    expect(a.count).toBe(3);
    expect(a.chunks.map((c: { start: number; end: number }) => [c.start, c.end]))
      .toEqual([[0, 100], [80, 180], [160, 250]]);
    expect(a.chunks[0].text.length).toBe(100);
    expect(a.chunks[1].start).toBe(80);
    // Full coverage: the spans together must reconstruct the whole input.
    expect(a.chunks[a.chunks.length - 1].end).toBe(250);
    // Overlap is real: the tail of chunk 0 is the head of chunk 1.
    expect(a.chunks[1].text.slice(0, 20)).toBe(a.chunks[0].text.slice(-20));

    const b = JSON.parse(await readFile(join(outDir, 'b.chunks.json'), 'utf8'));
    expect(b.count).toBe(1);

    // Every artifact carries a real hash and byte count.
    for (const art of result.run.outputs) {
      expect(art.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(art.bytes).toBeGreaterThan(0);
      expect(art.mimeType).toBe('application/json');
    }
  });

  test('an invalid parameter combination fails preflight, writing nothing', async () => {
    await seed({ 'a.txt': 'hello' });
    await addAndSave(makeStep({
      id: 'chunk', taskId: 'chunk', inputPath: 'context/source',
      outputDirectory: 'out/chunk', recipeId: 'builtin-chunk-text', recipeVersion: '1.0.0',
      parameters: { size: 10, overlap: 10 },   // overlap >= size never advances
    }));
    const loaded = await loadProject(dir);
    await expect(runStep({ project: loaded.project, layout, step: loaded.project.steps[0]! })).rejects.toThrow(LaimaError);

    const runs = await listRuns(layout);
    expect(runs[0]!.state).toBe('failed');
    // No output directory was published.
    await expect(readdir(join(dir, 'out/chunk'))).rejects.toThrow();
  });

  test('parameters outside the schema range are rejected before execution', async () => {
    await seed({ 'a.txt': 'hello' });
    await addAndSave(makeStep({
      id: 'chunk', taskId: 'chunk', inputPath: 'context/source',
      outputDirectory: 'out/chunk', recipeId: 'builtin-chunk-text', recipeVersion: '1.0.0',
      parameters: { size: -5 },
    }));
    const loaded = await loadProject(dir);
    try {
      await runStep({ project: loaded.project, layout, step: loaded.project.steps[0]! });
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as LaimaError).code).toBe('E_SCHEMA_INVALID');
    }
  });
});

describe('builtin CSV analysis computes real statistics', () => {
  test('numeric columns get finite min/max/mean/stddev', async () => {
    await mkdir(join(dir, 'context/source'), { recursive: true });
    await writeFile(join(dir, 'context/source/data.csv'),
      'name,score\n"Doe, John",10\nJane,20\nSam,30\n');
    await addAndSave(makeStep({
      id: 'stats', taskId: 'data-analysis', inputPath: 'context/source',
      outputDirectory: 'out/stats', recipeId: 'builtin-data-analysis-csv', recipeVersion: '1.0.0',
    }));
    const loaded = await loadProject(dir);
    const result = await runStep({ project: loaded.project, layout, step: loaded.project.steps[0]! });
    expect(result.run.state).toBe('succeeded');

    const out = JSON.parse(await readFile(join(dir, 'out/stats', result.run.id, 'data.stats.json'), 'utf8'));
    expect(out.rows).toBe(3);
    const score = out.columns.find((c: { name: string }) => c.name === 'score');
    expect(score.type).toBe('number');
    expect(score.min).toBe(10);
    expect(score.max).toBe(30);
    expect(score.mean).toBe(20);
    expect(Number.isFinite(score.stddev)).toBe(true);

    // The quoted field containing a comma must NOT have been split.
    const name = out.columns.find((c: { name: string }) => c.name === 'name');
    expect(name.type).toBe('string');
    expect(name.distinct).toBe(3);
  });
});

describe('two-step pipeline with an upstream reference', () => {
  test('the second step consumes exactly the first step\'s published artifacts', async () => {
    await seed({ 'a.txt': 'alpha', 'b.txt': 'beta' });
    await addAndSave(makeStep({
      id: 'chunk', taskId: 'chunk', inputPath: 'context/source',
      outputDirectory: 'out/chunk', recipeId: 'builtin-chunk-text', recipeVersion: '1.0.0',
    }));
    await addAndSave(makeStep({
      id: 'idx', taskId: 'index', fromStep: 'chunk', mode: 'aggregate',
      outputDirectory: 'out/idx', recipeId: 'builtin-index-folder', recipeVersion: '1.0.0',
    }));

    const loaded = await loadProject(dir);
    const result = await runWorkflow({ project: loaded.project, layout });
    expect(result.failed).toBe(0);
    expect(result.succeeded).toBe(2);

    const idxRun = await latestSuccessfulRun(layout, 'idx');
    const index = JSON.parse(await readFile(join(dir, 'out/idx', idxRun!.id, 'index.json'), 'utf8'));
    // Exactly the two chunk manifests, and NOT the artifacts.json manifest.
    expect(index.count).toBe(2);
    const paths: string[] = index.entries.map((e: { path: string }) => e.path);
    expect(paths.sort()).toEqual(['a.chunks.json', 'b.chunks.json']);
    expect(paths).not.toContain('artifacts.json');
  });

  test('a downstream step is skipped when its upstream fails (no stale read)', async () => {
    await seed({ 'a.txt': 'alpha' });
    await addAndSave(makeStep({
      id: 'chunk', taskId: 'chunk', inputPath: 'context/source',
      outputDirectory: 'out/chunk', recipeId: 'builtin-chunk-text', recipeVersion: '1.0.0',
      parameters: { size: 5, overlap: 5 },       // guaranteed failure
    }));
    await addAndSave(makeStep({
      id: 'idx', taskId: 'index', fromStep: 'chunk', mode: 'aggregate',
      outputDirectory: 'out/idx', recipeId: 'builtin-index-folder', recipeVersion: '1.0.0',
    }));

    const loaded = await loadProject(dir);
    const result = await runWorkflow({ project: loaded.project, layout, continueOnError: true });
    expect(result.outcomes[0]!.state).toBe('failed');
    expect(result.outcomes[1]!.state).toBe('skipped');
    expect(result.outcomes[1]!.skipReason).toContain('upstream');
  });
});

describe('failure preserves the previous successful output (F06)', () => {
  test('a later failing run does not touch the earlier published artifacts', async () => {
    await seed({ 'a.txt': 'alpha' });
    await addAndSave(makeStep({
      id: 'chunk', taskId: 'chunk', inputPath: 'context/source',
      outputDirectory: 'out/chunk', recipeId: 'builtin-chunk-text', recipeVersion: '1.0.0',
    }));

    const first = await loadProject(dir);
    const good = await runStep({ project: first.project, layout, step: first.project.steps[0]! });
    const goodDir = join(dir, 'out/chunk', good.run.id);
    const goodContent = await readFile(join(goodDir, 'a.chunks.json'), 'utf8');

    // Now break the step and run again.
    const broken = { ...first.project.steps[0]!, inference: { ...first.project.steps[0]!.inference, parameters: { size: 5, overlap: 5 } } };
    await expect(runStep({ project: first.project, layout, step: broken })).rejects.toThrow();

    // The earlier output is byte-identical and still present.
    expect(await readFile(join(goodDir, 'a.chunks.json'), 'utf8')).toBe(goodContent);
    expect((await latestSuccessfulRun(layout, 'chunk'))!.id).toBe(good.run.id);
  });
});

describe('outdated reuse (W03)', () => {
  test('an unchanged step is skipped, and an edited input un-skips it', async () => {
    await seed({ 'a.txt': 'alpha' });
    await addAndSave(makeStep({
      id: 'chunk', taskId: 'chunk', inputPath: 'context/source',
      outputDirectory: 'out/chunk', recipeId: 'builtin-chunk-text', recipeVersion: '1.0.0',
    }));

    const loaded = await loadProject(dir);
    const step = loaded.project.steps[0]!;
    const first = await runStep({ project: loaded.project, layout, step });
    expect(first.skipped).toBe(false);

    const second = await runStep({ project: loaded.project, layout, step, onlyOutdated: true });
    expect(second.skipped).toBe(true);
    expect(second.run.id).toBe(first.run.id);

    // POSITIVE CONTROL: editing the input must produce a NEW run. Without this
    // the skip above could be an unconditional skip and still look correct.
    await writeFile(join(dir, 'context/source/a.txt'), 'alpha changed');
    const third = await runStep({ project: loaded.project, layout, step, onlyOutdated: true });
    expect(third.skipped).toBe(false);
    expect(third.run.id).not.toBe(first.run.id);
    expect(third.run.fingerprint).not.toBe(first.run.fingerprint);
  });
});

describe('run recovery (W04)', () => {
  test('a run left in "running" is recovered as failed, never as succeeded', async () => {
    await seed({ 'a.txt': 'alpha' });
    await writeRun(layout, {
      id: 'orphan-run', projectId: 'itest', stepId: 'chunk', state: 'running',
      fingerprint: 'x', recipeId: 'builtin-chunk-text', recipeVersion: '1.0.0',
      engineVersion: '1.0.0', parameters: {}, inputs: [], outputs: [],
      startedAt: new Date().toISOString(),
    });
    const recovered = await recoverInterruptedRuns(layout);
    expect(recovered.length).toBe(1);
    expect(recovered[0]!.state).toBe('failed');
    expect(recovered[0]!.error?.retryable).toBe(true);
    expect(await latestSuccessfulRun(layout, 'chunk')).toBeNull();
  });
});

describe('staleness reporting', () => {
  test('a never-run step is reported as never-run, a completed one as up-to-date', async () => {
    await seed({ 'a.txt': 'alpha' });
    await addAndSave(makeStep({
      id: 'chunk', taskId: 'chunk', inputPath: 'context/source',
      outputDirectory: 'out/chunk', recipeId: 'builtin-chunk-text', recipeVersion: '1.0.0',
    }));
    const loaded = await loadProject(dir);
    expect((await reportStaleness(loaded.project, layout))[0]!.state).toBe('never-run');
    await runStep({ project: loaded.project, layout, step: loaded.project.steps[0]! });
    expect((await reportStaleness(loaded.project, layout))[0]!.state).toBe('up-to-date');
  });
});

describe('scanner behaviour on a real tree', () => {
  test('control files and directories are excluded, unicode names survive', async () => {
    await seed({
      'a.txt': 'alpha',
      'Пример с пробелом.txt': 'юникод',
      '.DS_Store': 'junk',
      'nested/deep.txt': 'deep',
    });
    await mkdir(join(dir, 'context/source/.git'), { recursive: true });
    await writeFile(join(dir, 'context/source/.git/config'), 'junk');

    const flat = await scanContext(join(dir, 'context/source'));
    // The scanner sorts byte-wise for cross-platform determinism, so ASCII
    // sorts before Cyrillic. Asserting the scanner's own order (not a
    // locale-dependent re-sort) is the point.
    expect(flat.files.map((f) => f.relativePath)).toEqual(['a.txt', 'Пример с пробелом.txt']);
    expect(flat.skipped.some((s) => s.reason === 'control-file')).toBe(true);
    expect(flat.skipped.some((s) => s.reason === 'control-directory')).toBe(true);

    const deep = await scanContext(join(dir, 'context/source'), { recursive: true });
    expect(deep.files.map((f) => f.relativePath)).toContain('nested/deep.txt');
    // Positive control: recursion genuinely adds rows.
    expect(deep.files.length).toBeGreaterThan(flat.files.length);
  });

  test('an empty directory is valid but a missing one is an error', async () => {
    await mkdir(join(dir, 'empty'), { recursive: true });
    const scan = await scanContext(join(dir, 'empty'));
    expect(scan.files).toEqual([]);
    await expect(scanContext(join(dir, 'does-not-exist'))).rejects.toThrow(LaimaError);
  });

  test('a file whose extension lies about its content is flagged, not trusted', async () => {
    await mkdir(join(dir, 'liar'), { recursive: true });
    // PNG magic bytes in a file named .txt
    await writeFile(join(dir, 'liar/fake.txt'), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]));
    const scan = await scanContext(join(dir, 'liar'));
    expect(scan.files[0]!.typeMismatch).toBe(true);
    expect(scan.files[0]!.mimeType).toBe('image/png');
    expect(scan.files[0]!.detection).toBe('magic');
  });
});

describe('collision policies (F06)', () => {
  test('"fail" refuses to overwrite an existing output', async () => {
    await seed({ 'a.txt': 'alpha' });
    const step = makeStep({
      id: 'chunk', taskId: 'chunk', inputPath: 'context/source',
      outputDirectory: 'out/fixed', recipeId: 'builtin-chunk-text', recipeVersion: '1.0.0',
      collision: 'fail',
    });
    await addAndSave(step);
    const loaded = await loadProject(dir);
    await runStep({ project: loaded.project, layout, step: loaded.project.steps[0]! });
    // The second run writes to the same fixed directory and must refuse.
    await expect(runStep({ project: loaded.project, layout, step: loaded.project.steps[0]! })).rejects.toThrow(LaimaError);
  });

  test('"replace-confirmed" needs the explicit confirmation flag', async () => {
    await seed({ 'a.txt': 'alpha' });
    const step = makeStep({
      id: 'chunk', taskId: 'chunk', inputPath: 'context/source',
      outputDirectory: 'out/fixed2', recipeId: 'builtin-chunk-text', recipeVersion: '1.0.0',
      collision: 'replace-confirmed',
    });
    await addAndSave(step);
    const loaded = await loadProject(dir);
    try {
      await runStep({ project: loaded.project, layout, step: loaded.project.steps[0]! });
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as LaimaError).code).toBe('E_APPROVAL_REQUIRED');
    }
    // With confirmation it proceeds.
    const ok = await runStep({
      project: loaded.project, layout, step: loaded.project.steps[0]!, confirmReplace: true,
    });
    expect(ok.run.state).toBe('succeeded');
  });
});

describe('revision conflict (P04)', () => {
  test('a stale revision is refused rather than clobbering', async () => {
    const loaded = await loadProject(dir);
    await saveProject(layout, { ...loaded.project, name: 'First' }, loaded.project.revision);
    // Second writer still holds the OLD revision number.
    try {
      await saveProject(layout, { ...loaded.project, name: 'Second' }, loaded.project.revision);
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as LaimaError).code).toBe('E_REVISION_CONFLICT');
    }
    expect((await loadProject(dir)).project.name).toBe('First');
  });
});
