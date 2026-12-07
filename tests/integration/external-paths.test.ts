import { describe, expect, test, beforeEach, afterEach } from 'bun:test';
import { mkdtemp, rm, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, saveProject, addStep } from '../../src/core/project/store.ts';
import { makeStep } from '../../src/core/project/step-factory.ts';
import { runStep } from '../../src/core/run/runner.ts';
import { main } from '../../src/cli/index.ts';
import { LaimaError } from '../../src/contracts/errors.ts';
import type { ProjectLayout } from '../../src/core/paths.ts';
import type { Project } from '../../src/contracts/types.ts';

/**
 * External absolute paths (ARCHITECTURE.md §2).
 *
 * The specification permits BOTH project-relative paths and "explicit external
 * absolute paths" with a portability warning. A relative path must still be
 * confined to the project root (S02 traversal defence), but an absolute path
 * the user deliberately typed must be honoured — otherwise `laima infer`,
 * which is defined as taking arbitrary input and output folders, can never
 * work at all.
 */

let projectDir: string;
let externalIn: string;
let externalOut: string;
let project: Project;
let layout: ProjectLayout;

beforeEach(async () => {
  projectDir = await mkdtemp(join(tmpdir(), 'laima-proj-'));
  externalIn = await mkdtemp(join(tmpdir(), 'laima-extin-'));
  externalOut = await mkdtemp(join(tmpdir(), 'laima-extout-'));
  const created = await createProject(projectDir, 'ext', 'External');
  project = created.project;
  layout = created.layout;
});
afterEach(async () => {
  for (const d of [projectDir, externalIn, externalOut]) {
    await rm(d, { recursive: true, force: true });
  }
});

describe('explicit absolute paths outside the project root', () => {
  test('an absolute input directory is accepted', async () => {
    await writeFile(join(externalIn, 'a.txt'), 'hello external world');

    const step = makeStep({
      id: 'chunk', taskId: 'chunk',
      inputPath: externalIn,                    // absolute, outside the project
      outputDirectory: join(externalOut, 'chunks'),
      recipeId: 'builtin-chunk-text', recipeVersion: '1.0.0',
    });
    const saved = await saveProject(layout, addStep(project, step), project.revision);

    const result = await runStep({ project: saved, layout, step: saved.steps[0]! });
    expect(result.run.state).toBe('succeeded');
    expect(result.run.outputs.length).toBe(1);

    const produced = await readdir(join(externalOut, 'chunks', result.run.id));
    expect(produced).toContain('a.chunks.json');
    const parsed = JSON.parse(
      await readFile(join(externalOut, 'chunks', result.run.id, 'a.chunks.json'), 'utf8'),
    );
    expect(parsed.chunks[0].text).toBe('hello external world');
  });

  test('a RELATIVE path that escapes the project root is still rejected', async () => {
    // The traversal defence must survive the fix above. This is the control:
    // if allowing absolute paths accidentally disabled containment, this fails.
    await mkdir(join(projectDir, 'inside'), { recursive: true });
    await writeFile(join(projectDir, 'inside', 'a.txt'), 'x');

    const step = makeStep({
      id: 'esc', taskId: 'chunk',
      inputPath: '../../../etc',               // relative traversal
      outputDirectory: 'out',
      recipeId: 'builtin-chunk-text', recipeVersion: '1.0.0',
    });
    const saved = await saveProject(layout, addStep(project, step), project.revision);

    try {
      await runStep({ project: saved, layout, step: saved.steps[0]! });
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as LaimaError).code).toBe('E_PATH_FORBIDDEN');
    }
  });

  test('a relative path INSIDE the project root still resolves', async () => {
    await mkdir(join(projectDir, 'ctx'), { recursive: true });
    await writeFile(join(projectDir, 'ctx', 'a.txt'), 'inside');

    const step = makeStep({
      id: 'rel', taskId: 'chunk', inputPath: 'ctx', outputDirectory: 'out',
      recipeId: 'builtin-chunk-text', recipeVersion: '1.0.0',
    });
    const saved = await saveProject(layout, addStep(project, step), project.revision);
    const result = await runStep({ project: saved, layout, step: saved.steps[0]! });
    expect(result.run.state).toBe('succeeded');
  });
});

describe('laima infer end to end', () => {
  test('arbitrary external input and output folders work', async () => {
    await writeFile(join(externalIn, 'doc.txt'), 'one two three four five');

    let stdout = '';
    const code = await main([
      'infer',
      '--input', externalIn,
      '--output', externalOut,
      '--target', 'chunk',
      '--recipe', 'builtin-chunk-text',
      '--recipe-version', '1.0.0',
      '--format', 'json',
    ], { stdout: (s) => { stdout += s; }, stderr: () => {} });

    expect(code).toBe(0);
    const parsed = JSON.parse(stdout);
    expect(parsed.ok).toBe(true);
    expect(parsed.data.state).toBe('succeeded');

    // A real file must exist on disk in the requested output folder.
    const runDir = join(externalOut, parsed.data.runId);
    const files = await readdir(runDir);
    expect(files).toContain('doc.chunks.json');
    const chunks = JSON.parse(await readFile(join(runDir, 'doc.chunks.json'), 'utf8'));
    expect(chunks.chunks[0].text).toBe('one two three four five');
  });
});
