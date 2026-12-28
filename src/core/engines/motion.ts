import { join, basename, extname } from 'node:path';
import type { ExecuteContext } from './adapter.ts';
import { runProcess } from '../process/spawn.ts';
import { which as whichBin } from '../runtime-compat.ts';
import { LaimaError } from '../../contracts/errors.ts';

/**
 * Motion: turning stills into video, and the ladder between the ways to do it.
 *
 * Adopted from ai-mentat-local-studio, whose motion.js makes the ordering an
 * explicit correctness property rather than a preference:
 *
 *     kenburns (ffmpeg) < animatediff < wan < ltx
 *
 * Its reasoning transfers exactly. LTX-2.3 is a MEASURED 27.5 GB of weights;
 * offering it to a machine that cannot hold it means a 27.5 GB download that
 * fails at load — after the download. So the cheap rung must stay cheap, and
 * a missing runtime must DEGRADE to it rather than fail the run.
 *
 * laima had `image-to-video` and `text-to-video` marked "no recipe" while
 * ffmpeg — already a declared engine, already present — could produce video
 * from a still the whole time. That was not a missing model; it was a missing
 * rung.
 *
 * What Ken Burns is NOT: real motion. Nothing moves in the scene, the camera
 * does. The recipe notes say so, because a user expecting generated motion
 * from a pan is going to be disappointed by a correct result.
 */

export const MOTION_LADDER = [
  { id: 'kenburns', realMotion: false, engine: 'ffmpeg', weightsGb: 0 },
  { id: 'animatediff', realMotion: true, engine: 'stable-diffusion-cpp', weightsGb: 2 },
  { id: 'wan', realMotion: true, engine: 'wan-i2v', weightsGb: 9 },
  { id: 'ltx', realMotion: true, engine: 'ltx', weightsGb: 27.5 },
] as const;

export interface KenBurnsOptions {
  seconds: number;
  fps: number;
  size: number;
  /** Zoom direction: in (default) or out. */
  direction: 'in' | 'out';
}

/**
 * Pan-and-zoom a still into a clip with ffmpeg's zoompan filter.
 *
 * zoompan's `d` is in FRAMES, not seconds, and getting that wrong produces a
 * clip of the right duration whose motion finishes in the first instant —
 * which looks like a bug in the easing rather than in the arithmetic.
 */
export async function kenBurns(
  input: string, output: string, opts: KenBurnsOptions, ctx?: ExecuteContext,
): Promise<void> {
  const ffmpeg = whichBin('ffmpeg');
  if (!ffmpeg) {
    throw new LaimaError('E_UNAVAILABLE', 'ffmpeg is required for Ken Burns motion', {
      hint: 'Install ffmpeg and ensure it is on PATH. laima never installs engines implicitly.',
    });
  }
  const frames = Math.max(1, Math.round(opts.seconds * opts.fps));
  // Per-frame zoom step, so the move completes exactly at the last frame
  // whatever the duration — a fixed step would race or crawl as length changes.
  const span = 0.5;
  const step = (span / frames).toFixed(6);
  const expr = opts.direction === 'out'
    ? `max(1.5-${step}*on,1.0)`
    : `min(1.0+${step}*on,1.5)`;

  const res = await runProcess({
    argv: [ffmpeg, '-nostdin', '-v', 'error', '-y', '-loop', '1', '-i', input,
      '-vf', `zoompan=z='${expr}':d=${frames}:s=${opts.size}x${opts.size},fps=${opts.fps}`,
      '-t', String(opts.seconds), '-pix_fmt', 'yuv420p', output],
    timeoutMs: 600_000,
    ...(ctx ? { signal: ctx.signal } : {}),
  });
  if (res.code !== 0) {
    throw new LaimaError('E_EXECUTION_FAILED',
      `ffmpeg exited ${res.code} producing ${basename(output)}`, { hint: res.stderr.slice(0, 300) });
  }
}

/** One clip per input still. */
export async function runKenBurns(ctx: ExecuteContext): Promise<void> {
  const seconds = clampNum(ctx.parameters.seconds, 1, 60, 6);
  const fps = clampNum(ctx.parameters.fps, 1, 60, 8);
  const size = clampNum(ctx.parameters.size, 64, 2048, 512);
  const direction = ctx.parameters.direction === 'out' ? 'out' : 'in';

  for (const f of ctx.files) {
    const out = join(ctx.stagingDir, `${basename(f.relativePath, extname(f.relativePath))}.mp4`);
    await kenBurns(f.absolutePath, out, { seconds, fps, size, direction }, ctx);
  }
}

function clampNum(v: unknown, lo: number, hi: number, dflt: number): number {
  const n = typeof v === 'number' ? v : Number.NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : dflt;
}
