/**
 * The motion ladder's ORDER is a correctness property, not a preference.
 *
 * Taken verbatim as a principle from ai-mentat-local-studio's motion.js,
 * which pins the same ordering with a test "so it cannot silently invert
 * during a retune". Its reasoning: LTX-2.3 is a measured 27.5 GB download
 * that fails at LOAD time on a machine that cannot hold it — after the
 * download. If the ladder inverted, the estimator would recommend the most
 * expensive option to the weakest machine.
 */
import { test, expect, describe } from 'bun:test';
import { MOTION_LADDER } from '../../src/core/engines/motion.ts';

describe('motion ladder', () => {
  test('rungs are ordered cheapest-first by weight size', () => {
    for (let i = 1; i < MOTION_LADDER.length; i++) {
      expect(
        MOTION_LADDER[i]!.weightsGb,
        `${MOTION_LADDER[i]!.id} must not be cheaper than ${MOTION_LADDER[i - 1]!.id}`,
      ).toBeGreaterThanOrEqual(MOTION_LADDER[i - 1]!.weightsGb);
    }
  });

  test('the cheapest rung needs NO weights, which is why it always works', () => {
    expect(MOTION_LADDER[0]!.weightsGb).toBe(0);
    expect(MOTION_LADDER[0]!.engine).toBe('ffmpeg');
  });

  test('the cheap rung is honest about not being real motion', () => {
    // A pan over a still is a correct result that disappoints anyone who
    // expected generated motion. The flag is what lets a caller say so.
    expect(MOTION_LADDER[0]!.realMotion).toBe(false);
    expect(MOTION_LADDER.slice(1).every((r) => r.realMotion)).toBe(true);
  });
});
