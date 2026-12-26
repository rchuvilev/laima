/**
 * The transformers-js engine: ONNX models run in-process under Bun/Node.
 *
 * This is the only engine family that actually executes a MODEL on this
 * device. The native C++ engines (llama-cpp, whisper-cpp, sd-cpp, ...) are
 * declared in the catalog but their binaries are absent, and the native
 * onnxruntime-node does not link against musl at all
 * (`__getauxval: symbol not found`), which is why the WEB build is used.
 *
 * These tests are about WIRING, not model quality: they must stay fast and
 * must not require a 265 MB download. Anything needing real weights is
 * skipped with a reason rather than silently passing.
 */
import { test, expect, describe } from 'bun:test';
import { existsSync } from 'node:fs';
import '../../src/core/engines/transformers-adapter.ts';
import { getAdapter } from '../../src/core/engines/adapter.ts';
import { listRecipes } from '../../src/core/catalog/recipes.ts';
import { ENGINES } from '../../src/core/catalog/engines.ts';
import { modelHome, weightsPresent } from '../../src/core/engines/transformers.ts';

describe('transformers-js engine registration', () => {
  test('the adapter is registered under the id its recipes reference', () => {
    const recipes = listRecipes({ engineId: 'transformers-js' });
    expect(recipes.length).toBeGreaterThan(0);
    for (const r of recipes) {
      const adapter = getAdapter(r.adapterId);
      expect(adapter).not.toBeNull();
    }
  });

  test('the engine is declared as a js-worker, not a native cli', () => {
    const engine = ENGINES.find((e) => e.id === 'transformers-js');
    expect(engine).toBeDefined();
    expect(engine!.kind).toBe('js-worker');
  });

  test('probe reports available WITHOUT requiring a native binary on PATH', async () => {
    // The old probe returned "no detection probe defined for this engine
    // kind", which made a usable engine look missing. Availability here means
    // the runtime can load, not that a binary exists.
    const adapter = getAdapter('transformers-js')!;
    const r = await adapter.probe();
    expect(r.available).toBe(true);
    expect(r.reason).toBeNull();
  });

  test('probe never claims a version it did not read', async () => {
    const adapter = getAdapter('transformers-js')!;
    const r = await adapter.probe();
    // Either a real version string, or null — never "unknown" as a fake value.
    if (r.version !== null) expect(r.version).toMatch(/^\d+\.\d+/);
  });
});

describe('weights are reported honestly', () => {
  test('a model directory that does not exist is reported absent, not empty', () => {
    expect(weightsPresent('definitely-not-a-model-xyz')).toBe(false);
  });

  test('modelHome is overridable so tests never touch the real cache', () => {
    const prev = process.env.LAIMA_HOME;
    process.env.LAIMA_HOME = '/tmp/laima-home-probe';
    expect(modelHome()).toContain('/tmp/laima-home-probe');
    if (prev === undefined) delete process.env.LAIMA_HOME;
    else process.env.LAIMA_HOME = prev;
  });

  test('prepare refuses with a named missing dependency instead of downloading', async () => {
    const adapter = getAdapter('transformers-js')!;
    const recipe = listRecipes({ engineId: 'transformers-js' })[0]!;
    const result = await adapter.prepare({
      recipe,
      parameters: {},
      files: [],
      upstream: [],
      stagingDir: '/tmp',
      mode: 'batch',
      events: { emit: () => {} } as never,
      signal: new AbortController().signal,
      projectRoot: '/tmp',
    });
    // On a machine without the weights this must be a clean, explained
    // refusal — never an implicit network fetch (M03: no silent downloads).
    if (!result.ready) {
      expect(result.reason).toBeTruthy();
      expect(result.missingDependencies?.length).toBeGreaterThan(0);
    }
  });
});

describe('embedding execution', () => {
  const haveWeights = weightsPresent('multilingual-e5-small');

  test.skipIf(!haveWeights)('embeds text and writes vectors of a stable width', async () => {
    const { embedTexts } = await import('../../src/core/engines/transformers.ts');
    const vecs = await embedTexts(['привет мир', 'hello world']);
    expect(vecs.length).toBe(2);
    expect(vecs[0]!.length).toBe(384);
    // Different sentences must not collapse to the same vector.
    expect(vecs[0]![0]).not.toBe(vecs[1]![0]);
  }, 120_000);

  test.skipIf(!haveWeights)('a vector is L2-normalised, so cosine is a dot product', async () => {
    const { embedTexts } = await import('../../src/core/engines/transformers.ts');
    const [v] = await embedTexts(['normalisation check']);
    const norm = Math.sqrt(v!.reduce((s, x) => s + x * x, 0));
    expect(Math.abs(norm - 1)).toBeLessThan(0.01);
  }, 120_000);
});
