/**
 * Run-time estimation, adapted from ai-mentat-local-studio's capacity probe.
 *
 * Its design note states the case: a control is "meaningless without telling
 * the user what it will cost them". laima's version of that problem is
 * sharper — an upscale measured at 730 s with no warning is indistinguishable
 * from a hang.
 */
import { test, expect, describe, beforeEach } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function fresh(): Promise<void> {
  const home = await mkdtemp(join(tmpdir(), 'laima-cal-'));
  process.env.LAIMA_HOME = home;
}

describe('estimateSeconds', () => {
  beforeEach(fresh);

  test('a measured recipe returns its measured cost', async () => {
    const { estimateSeconds } = await import('../../src/core/run/estimate.ts');
    expect(await estimateSeconds('transformers-js-upscale', 1)).toBe(730);
  });

  test('cost scales with the number of input files', async () => {
    const { estimateSeconds } = await import('../../src/core/run/estimate.ts');
    expect(await estimateSeconds('transformers-js-captioning', 3)).toBe(149 * 3);
  });

  test('a builtin is instant, not merely fast', async () => {
    const { estimateSeconds } = await import('../../src/core/run/estimate.ts');
    expect(await estimateSeconds('builtin-chunk-text', 10)).toBe(0);
  });

  test('an UNMEASURED recipe returns null rather than a fabricated number', async () => {
    // 🔴 The important case. A guess here would be planned around.
    const { estimateSeconds } = await import('../../src/core/run/estimate.ts');
    expect(await estimateSeconds('some-recipe-nobody-timed', 1)).toBeNull();
  });
});

describe('calibration', () => {
  beforeEach(fresh);

  test('an observation moves the estimate toward reality', async () => {
    const m = await import('../../src/core/run/estimate.ts');
    const before = (await m.estimateSeconds('transformers-js-asr', 1))!;
    // The real run took half the baseline.
    await m.recordObservation('transformers-js-asr', 1, (before / 2) * 1000);
    const after = (await m.estimateSeconds('transformers-js-asr', 1))!;
    expect(after).toBeLessThan(before);
  });

  test('one pathological run cannot wreck every future estimate', async () => {
    // The clamp is the whole reason this is safe to enable by default:
    // a run that happened to include a cold model download must not teach
    // the estimator that everything takes 100x longer.
    const m = await import('../../src/core/run/estimate.ts');
    const base = (await m.estimateSeconds('transformers-js-tts', 1))!;
    await m.recordObservation('transformers-js-tts', 1, base * 1000 * 100);
    const after = (await m.estimateSeconds('transformers-js-tts', 1))!;
    expect(after).toBeLessThanOrEqual(base * 4);
  });

  test('a corrupt calibration file falls back instead of failing a run', async () => {
    const m = await import('../../src/core/run/estimate.ts');
    const { write } = await import('../../src/core/runtime-compat.ts');
    await write(join(process.env.LAIMA_HOME!, 'calibration.json'), 'not json at all');
    expect(await m.estimateSeconds('transformers-js-asr', 1)).toBe(153);
  });
});

describe('humanDuration', () => {
  test('reads at a glance at every scale', async () => {
    const { humanDuration } = await import('../../src/core/run/estimate.ts');
    expect(humanDuration(0)).toBe('instant');
    expect(humanDuration(38)).toBe('38s');
    expect(humanDuration(150)).toBe('2m30s');
    expect(humanDuration(7200)).toBe('2h00m');
  });
});
