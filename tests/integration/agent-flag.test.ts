/**
 * `--agent claude|codex` and the per-modality skills.
 *
 * These tests never make a billable call. They assert the SELECTION logic and
 * that a skill is found — the parts laima owns. Whether the agent answers
 * well is the skill's EVAL.md, checked by hand against a live account.
 */
import { test, expect, describe } from 'bun:test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { agentRecipeFor, agentModalities } from '../../src/core/catalog/modality.ts';

const ROOT = join(import.meta.dir, '../..');
const CLI = join(ROOT, 'src/cli/index.ts');

async function run(args: string[]): Promise<{ code: number; out: string }> {
  const p = Bun.spawn(['bun', 'run', CLI, ...args], { stdout: 'pipe', stderr: 'pipe' });
  const out = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text());
  return { code: await p.exited, out };
}

const base = ['infer', '--input', join(ROOT, 'docs/adr'), '--output', '/tmp/laima-agent-test'];

describe('--agent selection', () => {
  test('an unknown agent is refused and the known ones are named', async () => {
    const r = await run([...base, '--modality', 'text-to-text', '--agent', 'gpt4']);
    expect(r.code).toBe(2);
    expect(r.out).toContain('claude');
    expect(r.out).toContain('codex');
  });

  test('an EMPTY --agent runs locally instead of failing', async () => {
    // A shell script with an unset variable passes --agent "". Treating that
    // as an error would break every such caller for no benefit.
    const r = await run([...base, '--modality', 'text-to-json', '--agent', '', '--format', 'json']);
    expect(r.code).toBe(0);
  }, 120_000);

  test('a pair the agent cannot run is refused, not silently run locally', async () => {
    // Falling back would bill nothing and return a different KIND of answer
    // than asked for — the worst of both options.
    const r = await run([...base, '--modality', 'image-to-mask', '--agent', 'claude']);
    expect(r.code).toBe(3);
    expect(r.out).toMatch(/has no recipe for image-to-mask/);
  });

  test('--agent and --recipe together are refused: both pick the recipe', async () => {
    const r = await run([...base, '--modality', 'text-to-text', '--agent', 'claude',
      '--recipe', 'builtin-merge-text', '--recipe-version', '1.0.0']);
    expect(r.code).toBe(2);
  });
});

describe('agent capability map', () => {
  test('agents cover the pairs that need JUDGEMENT, and only those', async () => {
    // 🔴 This records WHY the agent list is 6 of 31, so a future reader does
    // not read the gap as an oversight.
    //
    // An agent is reachable only where BOTH sides are text-shaped AND the
    // task needs judgement. That excludes two groups:
    //
    //  1. Non-text modalities (image/audio/video/embedding/mesh). The CLI
    //     agents take text on stdin; `claude --file` wants a server-side
    //     file_id, not a local path. Captioning an image through an agent
    //     would mean uploading it, which the adapter's disabled network
    //     tools forbid by design.
    //  2. Deterministic text tasks — chunk, index, data-analysis,
    //     forecasting. These have exact answers that a builtin computes in
    //     milliseconds for free. Routing them to a billable model that is
    //     also WORSE at arithmetic would be a strict regression.
    const pairs = agentModalities('claude-code');
    for (const p of pairs) {
      expect(p, `${p} should be text-shaped on both sides`)
        .toMatch(/^(text|code|document|mixed)-to-(text|code|json)$/);
    }
    // Positive control: a deterministic pair stays OFF the agent list.
    expect(pairs).not.toContain('table-to-json');
    expect(pairs).not.toContain('timeseries-to-json');
  });

  test('claude reports the pairs it actually has recipes for', () => {
    const pairs = agentModalities('claude-code');
    expect(pairs.length).toBeGreaterThan(0);
    expect(pairs).toContain('text-to-text');
  });

  test('a pair with no agent recipe resolves to null, not to a local one', () => {
    expect(agentRecipeFor('image-to-mask', 'claude-code', 'batch')).toBeNull();
  });

  test('a supported pair resolves to an agent recipe, not a builtin', () => {
    const id = agentRecipeFor('text-to-text', 'claude-code', 'batch');
    expect(id).toBeTruthy();
    expect(id).toContain('claude');
  });
});

describe('modality skills', () => {
  test('every shipped skill has valid front matter with a name and description', async () => {
    const dirs = (await readdir(join(ROOT, 'skills'), { withFileTypes: true }))
      .filter((d) => d.isDirectory()).map((d) => d.name);
    expect(dirs.length).toBeGreaterThan(0);
    for (const d of dirs) {
      const text = await readFile(join(ROOT, 'skills', d, 'SKILL.md'), 'utf8');
      expect(text.startsWith('---\n'), `${d} must start with front matter`).toBe(true);
      expect(text, `${d} needs a name`).toMatch(/^name:\s*\S+/m);
      expect(text, `${d} needs a description`).toMatch(/^description:/m);
    }
  });

  test('skill directories are named after real modality pairs', async () => {
    const { knownModalities } = await import('../../src/core/catalog/modality.ts');
    const known = new Set(knownModalities());
    const dirs = (await readdir(join(ROOT, 'skills'), { withFileTypes: true }))
      .filter((d) => d.isDirectory()).map((d) => d.name);
    // A typo in a directory name means the skill is silently never loaded,
    // which looks exactly like the agent ignoring it.
    for (const d of dirs) expect(known.has(d), `"${d}" is not a modality pair`).toBe(true);
  });

  test('EVERY pair an agent can run has a skill — no silent gaps', async () => {
    // 🔴 This is the guard that matters. Adding an agent recipe for a new
    // pair without writing its skill leaves the agent unguided, and the
    // only symptom is a worse artifact — nothing fails, nothing warns.
    const dirs = new Set((await readdir(join(ROOT, 'skills'), { withFileTypes: true }))
      .filter((d) => d.isDirectory()).map((d) => d.name));
    for (const engine of ['claude-code', 'codex']) {
      for (const pair of agentModalities(engine)) {
        expect(dirs.has(pair), `${engine} can run ${pair} but skills/${pair}/SKILL.md is missing`).toBe(true);
      }
    }
  });

  test('every skill has an EVAL.md stating what good looks like', async () => {
    const dirs = (await readdir(join(ROOT, 'skills'), { withFileTypes: true }))
      .filter((d) => d.isDirectory()).map((d) => d.name);
    for (const d of dirs) {
      const text = await readFile(join(ROOT, 'skills', d, 'EVAL.md'), 'utf8').catch(() => '');
      expect(text.length, `skills/${d}/EVAL.md is missing or empty`).toBeGreaterThan(0);
    }
  });

  test('the text-to-text skill is actually found at run time', async () => {
    const r = await run([...base, '--modality', 'text-to-text', '--agent', 'claude',
      '--allow-candidate', '--prompt', 'Summarise.', '--format', 'jsonl']);
    // The call itself needs an authenticated account; the SELECTION of the
    // skill does not, and that is what is asserted.
    expect(r.out).toContain('skill: text-to-text');
  }, 180_000);
});
