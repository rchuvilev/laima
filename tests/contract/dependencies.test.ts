import { describe, expect, test } from 'bun:test';
import { RECIPES, requireRecipe } from '../../src/core/catalog/recipes.ts';
import { getEngine } from '../../src/core/catalog/engines.ts';
import { main } from '../../src/cli/index.ts';

/** Runs the real CLI in-process, capturing the streams separately. */
async function runCli(argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  const code = await main(argv, { stdout: (s) => { stdout += s; }, stderr: (s) => { stderr += s; } });
  return { code, stdout, stderr };
}

/**
 * Dependency-record honesty.
 *
 * The catalog already refuses to call a recipe `verified` without evidence.
 * These tests close the matching hole one level down: a *dependency* record
 * must not describe weights nobody located. A plausible-looking `files` entry
 * with an invented size or digest is exactly as misleading as a fabricated
 * qualification, and until now nothing in the suite read `dependencies` at
 * all — the whole field was untested, so the green suite said nothing about it.
 *
 * The digests asserted here were checked against the Hugging Face
 * `paths-info` API at the pinned revision; the sizes are the LFS blob sizes
 * reported there.
 */

const WEIGHTS = RECIPES.flatMap((r) => r.dependencies.filter((d) => d.kind === 'weights').map((d) => ({ r, d })));

describe('dependency records', () => {
  test('there is at least one weights dependency to check', () => {
    // A positive control for the suite itself: every assertion below iterates,
    // so an empty list would pass them all while testing nothing.
    expect(WEIGHTS.length).toBeGreaterThan(0);
  });

  test('every weights dependency pins a source and a revision', () => {
    for (const { r, d } of WEIGHTS) {
      expect(d.source, `${r.id} -> ${d.id} must name a source`).toBeTruthy();
      expect(d.revision, `${r.id} -> ${d.id} must pin a revision, not float on a branch`).toBeTruthy();
      expect(d.revision, `${r.id} -> ${d.id} revision must not be a branch name`).not.toBe('main');
    }
  });

  test('every declared file has a positive byte size, never a placeholder zero', () => {
    for (const { r, d } of WEIGHTS) {
      expect(d.files.length, `${r.id} -> ${d.id} must list files`).toBeGreaterThan(0);
      for (const f of d.files) {
        expect(f.path, `${r.id} -> ${d.id} file needs a path`).toBeTruthy();
        // `bytes` is optional in the type, so an absent size would silently
        // skip a `toBeGreaterThan` on undefined. Require it to be present.
        expect(typeof f.bytes, `${r.id} -> ${d.id} -> ${f.path} must declare a size`).toBe('number');
        expect(f.bytes ?? 0, `${r.id} -> ${d.id} -> ${f.path} size must be real, not 0`).toBeGreaterThan(0);
      }
    }
  });

  test('a declared sha256 is a real 64-hex digest, or absent — never a stub', () => {
    for (const { r, d } of WEIGHTS) {
      for (const f of d.files) {
        if (f.sha256 === undefined || f.sha256 === null) continue; // absent is honest (M07)
        expect(f.sha256, `${r.id} -> ${f.path} digest shape`).toMatch(/^[0-9a-f]{64}$/);
        expect(/^0+$/.test(f.sha256), `${r.id} -> ${f.path} must not be a zero stub`).toBe(false);
      }
    }
  });
});

describe('irodori-cpu text-to-speech recipes', () => {
  const MF = 'irodori-cpu-tts-mf';
  const V5 = 'irodori-cpu-tts-v5';

  test('both recipes exist and target text-to-speech', () => {
    for (const id of [MF, V5]) {
      const r = requireRecipe(id);
      expect(r.taskId).toBe('text-to-speech');
      expect(r.modalityId).toBe('text-to-audio');
      expect(r.engineId).toBe('irodori-cpu');
    }
  });

  test('the engine is registered as a native CLI with a real version probe', () => {
    const e = getEngine('irodori-cpu')!;
    expect(e.kind).toBe('native-cli');
    expect(e.binary).toBe('irodori-cpu');
    // Matches the actual output of a binary built from source: "irodori-cpu 0.1.7".
    const m = 'irodori-cpu 0.1.7'.match(new RegExp(e.versionPattern!));
    expect(m?.[1]).toBe('0.1.7');
  });

  test('they stay candidates: nothing here has been qualified by laima', () => {
    for (const id of [MF, V5]) {
      const r = requireRecipe(id);
      expect(r.qualification.every((q) => q.status === 'candidate')).toBe(true);
      // Upstream publishes RTFx numbers, but a vendor benchmark is not a laima
      // measurement and must not become a ranking prior.
      expect(r.speedPrior).toBeNull();
      expect(r.qualityPrior).toBeNull();
    }
  });

  test('platform support reflects what was measured, not what was hoped', () => {
    for (const id of [MF, V5]) {
      const r = requireRecipe(id);
      // Releases ship linux-x64 only, and dispatch.cpp has no SIMD path off
      // x86_64 ("no kernels for this ISA yet"). arm64 would be a promise.
      expect(r.requirements.os).toEqual(['linux']);
      expect(r.requirements.arch).toEqual(['x64']);
    }
  });

  test('the weights are pinned with the digests verified against the HF API', () => {
    const mf = requireRecipe(MF).dependencies[0]!;
    expect(mf.source).toBe('https://huggingface.co/sakasegawa/Irodori-TTS-v5-Small-MF-GGUF');
    expect(mf.revision).toBe('6b7f6db8ff613a2c176af66abca74abef3164246');
    expect(mf.license).toBe('MIT');
    expect(mf.files[0]!.bytes).toBe(1_647_491_296);
    expect(mf.files[0]!.sha256).toBe('4f490910588f6ca63165a397c822f7435d438830bbcbb68b36682c96b163d507');

    const v5 = requireRecipe(V5).dependencies[0]!;
    expect(v5.revision).toBe('2ee8d8a2446038ea34ef09d55f5c0ad51251af33');
    expect(v5.files[0]!.bytes).toBe(1_658_369_632);
    expect(v5.files[0]!.sha256).toBe('b7e32a22df96c0de6c720b8f1fefcb44e4f4f2660e8e55d1ca310e703ac6cda7');
  });

  test('disk requirement covers the weights it would actually download', () => {
    for (const id of [MF, V5]) {
      const r = requireRecipe(id);
      const need = r.dependencies.flatMap((d) => d.files).reduce((a, f) => a + (f.bytes ?? 0), 0);
      expect(r.requirements.minDiskBytes, `${id} must not understate its download`).toBeGreaterThanOrEqual(need);
    }
  });

  test('only the v5 variant offers voice captions, as upstream gates it', () => {
    const mfProps = requireRecipe(MF).parameters.properties ?? {};
    const v5Props = requireRecipe(V5).parameters.properties ?? {};
    expect('voiceCaption' in mfProps).toBe(false);
    expect('voiceCaption' in v5Props).toBe(true);
  });

  test('no precision flag promises bf16/int8, which need AVX-512 extensions', () => {
    for (const id of [MF, V5]) {
      const props = requireRecipe(id).parameters.properties ?? {};
      expect('precision' in props).toBe(false);
    }
  });

  test('a fully pinned recipe gets a real plan, while an unpinned one is refused', async () => {
    // Pinned: source + revision + path + bytes + sha256 are all present and
    // were verified upstream, so M07's "a plan binds exact versions, URLs,
    // digests and bytes" is satisfiable. Refusing here would not be caution,
    // it would be a false claim that the data is missing.
    const ok = await runCli(['model', 'plan-install', '--recipe', MF, '--format', 'json']);
    expect(ok.code, ok.stdout + ok.stderr).toBe(0);
    const plan = JSON.parse(ok.stdout);
    expect(plan.ok).toBe(true);
    expect(plan.data.downloads[0].url).toContain('/resolve/6b7f6db8ff613a2c176af66abca74abef3164246/');
    expect(plan.data.downloads[0].sha256).toBe('4f490910588f6ca63165a397c822f7435d438830bbcbb68b36682c96b163d507');
    expect(plan.data.downloads[0].bytes).toBe(1_647_491_296);
    // A plan is not permission to run: the engine is still unqualified.
    expect(plan.data.engineMustBeInstalledByUser).toBe(true);

    // Unpinned: sherpa-onnx declares no weights at all. Still refused.
    const refused = await runCli(['model', 'plan-install', '--recipe', 'sherpa-onnx-tts', '--format', 'json']);
    expect(refused.code).not.toBe(0);
    expect(JSON.parse(refused.stdout).error.code).toBe('E_UNAVAILABLE');
  });

  test('the notes disclose the Japanese-only and 60-second limits', () => {
    for (const id of [MF, V5]) {
      const notes = requireRecipe(id).qualification.map((q) => q.notes ?? '').join(' ');
      expect(/japanese/i.test(notes), `${id} must state the language limit`).toBe(true);
    }
    expect(/60 s|60 seconds/i.test(requireRecipe(MF).qualification[0]!.notes ?? '')).toBe(true);
  });
});
