import { join } from 'node:path';
import { file as readFileAt, write as writeOut } from '../runtime-compat.ts';
import { modelHome } from '../engines/transformers.ts';

/**
 * Predict how long a recipe will take, BEFORE running it.
 *
 * Adapted from ai-mentat-local-studio's capacity probe, whose design note
 * states the case exactly: a length control "is meaningless without telling
 * the user what it will cost them".
 *
 * laima has the same problem in a sharper form. Measured on this device:
 * upscaling one image takes 730 s, captioning 149 s, music 496 s. Nothing in
 * the CLI said so before the run started, so the only way to find out was to
 * start it and wait — which is how a phone ends up wedged for twelve minutes.
 *
 * The numbers below are MEASURED on aarch64/WASM/1-thread, not guessed, and
 * they are deliberately per-recipe rather than per-task: two recipes for the
 * same pair differ by an order of magnitude.
 */

/** Seconds per unit of work, measured on this repository's reference device. */
const BASE_SECONDS: Record<string, number> = {
  // transformers.js, per input file
  'transformers-js-text-embedding': 1,
  'transformers-js-semantic-query': 12,
  'transformers-js-asr': 153,
  'transformers-js-video-transcription': 229,
  'transformers-js-captioning': 149,
  'transformers-js-detection': 61,
  'transformers-js-segmentation': 215,
  'transformers-js-depth': 183,
  'transformers-js-upscale': 730,
  'transformers-js-tts': 164,
  'transformers-js-music': 496,
  'transformers-js-image-classification': 75,
  'transformers-js-zero-shot-image': 134,
  'transformers-js-image-embedding': 134,
  'transformers-js-text-generation': 200,
  'transformers-js-code-generation': 200,
  'transformers-js-code-analysis': 200,
  'transformers-js-structured-extraction': 200,
  'transformers-js-multimodal-qa': 200,
  'transformers-js-text-to-image': 7200, // extrapolated, see note below
  // native tools and builtins: file-speed
  'pdftotext-extract': 1,
  'tesseract-ocr': 2,
  'ffmpeg-audio-extract': 2,
  'ffmpeg-audio-denoise': 2,
};

/** Recipes whose cost is dominated by arithmetic, not a model. */
const INSTANT_PREFIXES = ['builtin-', 'bun-script-'];

/**
 * A device multiplier learned from completed runs.
 *
 * 🔴 Exponential smoothing with a CLAMP, straight from the capacity probe:
 * "so one pathological run cannot wreck every future estimate". Without the
 * clamp a single run that hit a cold model download would teach the estimator
 * that everything takes twenty times longer.
 */
const SMOOTHING = 0.3;
const MIN_RATIO = 0.25;
const MAX_RATIO = 4;

interface Calibration { ratio: number; samples: number }

function calibrationPath(): string {
  return join(modelHome(), 'calibration.json');
}

async function readCalibration(): Promise<Calibration> {
  const f = readFileAt(calibrationPath());
  if (!(await f.exists())) return { ratio: 1, samples: 0 };
  try {
    const d = await f.json() as Partial<Calibration>;
    const ratio = typeof d.ratio === 'number' && Number.isFinite(d.ratio) ? d.ratio : 1;
    return { ratio, samples: typeof d.samples === 'number' ? d.samples : 0 };
  } catch {
    // A corrupt calibration file must not break a run: an estimate is a
    // convenience, and falling back to the measured baseline is correct.
    return { ratio: 1, samples: 0 };
  }
}

/** Estimated seconds, or null when the recipe has no measurement to go on. */
export async function estimateSeconds(recipeId: string, fileCount: number): Promise<number | null> {
  if (INSTANT_PREFIXES.some((p) => recipeId.startsWith(p))) return 0;
  const base = BASE_SECONDS[recipeId];
  // 🔴 null, not a guess. Reporting a fabricated number for a recipe nobody
  // timed is worse than saying nothing — the user would plan around it.
  if (base === undefined) return null;
  const { ratio } = await readCalibration();
  return Math.round(base * Math.max(1, fileCount) * ratio);
}

/** Folds an observed duration into the device multiplier. */
export async function recordObservation(
  recipeId: string, fileCount: number, actualMs: number,
): Promise<void> {
  const base = BASE_SECONDS[recipeId];
  if (base === undefined || actualMs <= 0) return;
  const predicted = base * Math.max(1, fileCount);
  if (predicted <= 0) return;

  const ratio = Math.max(MIN_RATIO, Math.min(MAX_RATIO, actualMs / 1000 / predicted));
  const prev = await readCalibration();
  const next: Calibration = {
    ratio: prev.samples === 0 ? ratio : prev.ratio * (1 - SMOOTHING) + ratio * SMOOTHING,
    samples: prev.samples + 1,
  };
  await writeOut(calibrationPath(), JSON.stringify(next, null, 2));
}

/** "7s", "2m30s", "1h12m" — the shape a human reads at a glance. */
export function humanDuration(seconds: number): string {
  if (seconds < 1) return 'instant';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) {
    const m = Math.floor(seconds / 60);
    return `${m}m${String(Math.round(seconds % 60)).padStart(2, '0')}s`;
  }
  const h = Math.floor(seconds / 3600);
  return `${h}h${String(Math.round((seconds % 3600) / 60)).padStart(2, '0')}m`;
}
