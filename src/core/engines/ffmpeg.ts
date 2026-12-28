import { join, basename, extname } from 'node:path';
import type { Adapter, ExecuteContext } from './adapter.ts';
import { registerAdapter } from './adapter.ts';
import { ensureDir } from '../fsx.ts';
import { which as whichBin } from '../runtime-compat.ts';
import { runProcess } from '../process/spawn.ts';
import { LaimaError } from '../../contracts/errors.ts';

/**
 * FFmpeg adapter (R04): a real native engine driven by a FIXED argv.
 *
 * Note what is NOT here: no template string, no user-supplied flags, no shell.
 * Parameters are read as numbers and interpolated only as whole argv elements,
 * so a filename containing `; rm -rf /` is just a filename.
 */

const FFMPEG_PROGRESS = /time=(\d+):(\d{2}):(\d{2})\.(\d+)/;

export const ffmpegAdapter: Adapter = {
  id: 'ffmpeg',

  async probe() {
    const path = whichBin('ffmpeg');
    if (!path) {
      return { available: false, version: null, reason: 'ffmpeg not found on PATH' };
    }
    const res = await runProcess({ argv: [path, '-version'], timeoutMs: 10_000 }).catch(() => null);
    if (!res || res.code !== 0) {
      return { available: false, version: null, reason: 'ffmpeg is on PATH but did not answer -version' };
    }
    const version = /ffmpeg version (\S+)/.exec(res.stdout)?.[1] ?? null;
    return { available: true, version, reason: null };
  },

  async prepare() {
    const probe = await ffmpegAdapter.probe();
    return probe.available
      ? { ready: true }
      : { ready: false, reason: probe.reason ?? 'ffmpeg unavailable', missingDependencies: ['ffmpeg'] };
  },

  async execute(ctx: ExecuteContext): Promise<void> {
    const ffmpeg = whichBin('ffmpeg');
    if (!ffmpeg) {
      throw new LaimaError('E_UNAVAILABLE', 'ffmpeg is not installed', {
        hint: 'Install ffmpeg and ensure it is on PATH. laima does not install engines implicitly.',
      });
    }
    await ensureDir(ctx.stagingDir);

    // audio-to-audio: ffmpeg's own filters, no model involved. afftdn is a
    // real spectral denoiser, so this is a genuine enhancement rather than a
    // placeholder that copies the file.
    if (ctx.recipe.id === 'ffmpeg-kenburns') {
      const { runKenBurns } = await import('./motion.ts');
      await runKenBurns(ctx);
      return;
    }

    if (ctx.recipe.id === 'ffmpeg-audio-denoise') {
      for (const f of ctx.files) {
        const out = join(ctx.stagingDir, `${basename(f.relativePath, extname(f.relativePath))}.denoised.wav`);
        const res = await runProcess({
          argv: [ffmpeg, '-nostdin', '-v', 'error', '-y', '-i', f.absolutePath,
            '-af', 'afftdn=nf=-25,highpass=f=80,lowpass=f=7500', out],
          timeoutMs: 600_000, signal: ctx.signal,
        });
        if (res.code !== 0) {
          throw new LaimaError('E_EXECUTION_FAILED',
            `ffmpeg exited ${res.code} on ${f.relativePath}`, { hint: res.stderr.slice(0, 400) });
        }
      }
      return;
    }

    const sampleRate = clampInt(ctx.parameters.sampleRate, 8000, 192000, 16000);
    const channels = clampInt(ctx.parameters.channels, 1, 2, 1);

    ctx.events.emit('inference.started', { recipeId: ctx.recipe.id, files: ctx.files.length });

    let done = 0;
    for (const file of ctx.files) {
      ctx.signal.throwIfAborted();
      const out = join(ctx.stagingDir, `${basename(file.relativePath, extname(file.relativePath))}.wav`);
      const argv = [
        ffmpeg,
        '-nostdin',          // never block waiting on stdin
        '-hide_banner',
        '-loglevel', 'info',
        '-i', file.absolutePath,
        '-vn',               // explicit: a video container is converted to audio, not consumed as video
        '-ac', String(channels),
        '-ar', String(sampleRate),
        '-acodec', 'pcm_s16le',
        '-y',                // staging is per-run and empty; this overwrites nothing of the user's
        out,
      ];

      const result = await runProcess({
        argv,
        cwd: ctx.stagingDir,
        signal: ctx.signal,
        timeoutMs: 60 * 60 * 1000,
        onStderr: (chunk) => {
          // Real progress parsed from the engine's own output. When the total
          // duration is unknown the event stays indeterminate (R01).
          const m = FFMPEG_PROGRESS.exec(chunk);
          if (m) {
            const seconds = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
            ctx.events.progress('seconds', seconds, null);
          }
        },
      });

      if (result.cancelled) {
        throw new LaimaError('E_CANCELLED', 'ffmpeg run cancelled');
      }
      if (result.timedOut) {
        throw new LaimaError('E_EXECUTION_FAILED', `ffmpeg timed out on ${file.relativePath}`, { retryable: true });
      }
      if (result.code !== 0) {
        throw new LaimaError('E_EXECUTION_FAILED', `ffmpeg exited ${result.code} on ${file.relativePath}`, {
          hint: lastLines(result.stderr, 5),
          details: { exitCode: result.code },
        });
      }
      done += 1;
      ctx.events.progress('files', done, ctx.files.length);
    }
  },
};

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function lastLines(text: string, count: number): string {
  return text.trim().split('\n').slice(-count).join('\n');
}

registerAdapter(ffmpegAdapter);
