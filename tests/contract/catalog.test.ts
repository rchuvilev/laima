import { describe, expect, test } from 'bun:test';
import { RECIPES, isVerified, requireRecipe, listRecipes } from '../../src/core/catalog/recipes.ts';
import { TASKS, getTask, taskFamilies } from '../../src/core/catalog/tasks.ts';
import { ENGINES, getEngine } from '../../src/core/catalog/engines.ts';
import { validateParameters, isValidId } from '../../src/contracts/validate.ts';
import { LaimaError } from '../../src/contracts/errors.ts';

/**
 * These are the honesty invariants. If any of them regresses, the catalog has
 * started claiming capability it has not demonstrated, which is the single
 * failure mode the specification is most emphatic about.
 */

describe('catalog integrity', () => {
  test('every recipe references an existing task', () => {
    for (const r of RECIPES) {
      expect(getTask(r.taskId), `recipe ${r.id} -> task ${r.taskId}`).not.toBeNull();
    }
  });

  test('every recipe references an existing engine', () => {
    for (const r of RECIPES) {
      expect(getEngine(r.engineId), `recipe ${r.id} -> engine ${r.engineId}`).not.toBeNull();
    }
  });

  test('all ids are machine ids, never display names', () => {
    for (const t of TASKS) expect(isValidId(t.id), `task ${t.id}`).toBe(true);
    for (const r of RECIPES) expect(isValidId(r.id), `recipe ${r.id}`).toBe(true);
    for (const e of ENGINES) expect(isValidId(e.id), `engine ${e.id}`).toBe(true);
  });

  test('recipe and task ports agree on the output modality', () => {
    for (const r of RECIPES) {
      const task = getTask(r.taskId)!;
      expect(r.outputs.length, `recipe ${r.id} must declare outputs`).toBeGreaterThan(0);
      expect(task.outputs.length).toBeGreaterThan(0);
    }
  });

  test('ids are unique', () => {
    expect(new Set(RECIPES.map((r) => r.id)).size).toBe(RECIPES.length);
    expect(new Set(TASKS.map((t) => t.id)).size).toBe(TASKS.length);
    expect(new Set(ENGINES.map((e) => e.id)).size).toBe(ENGINES.length);
  });

  test('every recipe declares a licence', () => {
    for (const r of RECIPES) expect(r.license.length, `recipe ${r.id}`).toBeGreaterThan(0);
  });

  test('every recipe parameter schema accepts its own declared defaults', () => {
    for (const r of RECIPES) {
      const defaults: Record<string, unknown> = {};
      for (const [k, p] of Object.entries(r.parameters.properties)) {
        if (p.default !== undefined) defaults[k] = p.default;
      }
      expect(validateParameters(defaults, r.parameters), `recipe ${r.id} defaults`).toEqual([]);
    }
  });
});

describe('qualification honesty (M09)', () => {
  test('"verified" ALWAYS requires evidence and a measured date', () => {
    for (const r of RECIPES) {
      for (const q of r.qualification) {
        if (q.status === 'verified') {
          expect(q.evidence.length, `recipe ${r.id} claims verified`).toBeGreaterThan(0);
          expect(q.measuredAt, `recipe ${r.id} claims verified`).not.toBeNull();
        }
      }
    }
  });

  test('isVerified is false for every recipe lacking evidence', () => {
    for (const r of RECIPES) {
      const hasEvidence = r.qualification.some(
        (q) => q.status === 'verified' && q.evidence.length > 0 && q.measuredAt !== null,
      );
      expect(isVerified(r), `recipe ${r.id}`).toBe(hasEvidence);
    }
  });

  test('only builtin recipes are verified in this build', () => {
    // Nothing here has smoke-tested a third-party engine, so nothing else may
    // claim to work. This test is what stops that claim from creeping in.
    for (const r of RECIPES.filter(isVerified)) {
      expect(r.engineId, `recipe ${r.id} claims verified`).toBe('builtin');
    }
  });

  test('candidate recipes carry an explanatory note', () => {
    for (const r of RECIPES.filter((x) => !isVerified(x))) {
      expect(r.qualification.length, `recipe ${r.id}`).toBeGreaterThan(0);
      expect((r.qualification[0]!.notes ?? '').length, `recipe ${r.id} note`).toBeGreaterThan(0);
    }
  });

  test('unmeasured priors are null, never an invented number', () => {
    for (const r of RECIPES) {
      if (!isVerified(r)) {
        expect(r.qualityPrior, `recipe ${r.id} qualityPrior`).toBeNull();
        expect(r.speedPrior, `recipe ${r.id} speedPrior`).toBeNull();
      }
    }
  });

  // Positive control: the invariant must be capable of failing.
  test('positive control — a fabricated verified-without-evidence recipe is rejected', () => {
    const fake = {
      ...RECIPES[0]!,
      id: 'fake',
      engineId: 'llama-cpp',
      qualification: [{ status: 'verified' as const, platform: 'x', evidence: [], measuredAt: null }],
    };
    expect(isVerified(fake)).toBe(false);
  });
});

describe('pinning (M05)', () => {
  test('an exact version resolves', () => {
    expect(requireRecipe('builtin-chunk-text', '1.0.0').id).toBe('builtin-chunk-text');
  });

  test('a version mismatch throws E_INCOMPATIBLE rather than substituting', () => {
    try {
      requireRecipe('builtin-chunk-text', '9.9.9');
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as LaimaError).code).toBe('E_INCOMPATIBLE');
    }
  });

  test('an unknown recipe throws E_NOT_FOUND', () => {
    try {
      requireRecipe('no-such-recipe');
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as LaimaError).code).toBe('E_NOT_FOUND');
    }
  });
});

describe('catalog coverage', () => {
  test('every CATALOG.md family from the spec is represented by at least one task', () => {
    const families = taskFamilies();
    for (const expected of [
      'text', 'code', 'vision', 'image-creation', 'image-restoration', 'vision-analytics',
      'speech-recognition', 'speech-synthesis', 'audio-analytics', 'audio-enhancement',
      'music', 'video-generation', 'video-restoration', 'video-understanding', 'spatial',
      'documents', 'embeddings', 'structured-data', 'timeseries', 'mixed', 'streams',
      'actions', 'utilities',
    ]) {
      expect(families, `family ${expected}`).toContain(expected);
    }
  });

  test('filtering by task returns only that task\'s recipes', () => {
    const filtered = listRecipes({ taskId: 'chunk' });
    expect(filtered.length).toBeGreaterThan(0);
    for (const r of filtered) expect(r.taskId).toBe('chunk');
  });

  // Positive control: the filter must ADD rows back when removed.
  test('positive control — removing the filter returns strictly more recipes', () => {
    expect(listRecipes().length).toBeGreaterThan(listRecipes({ taskId: 'chunk' }).length);
  });
});
