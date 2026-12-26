import { spawn } from 'node:child_process';
import { LaimaError } from '../../contracts/errors.ts';
import type { RunProcessOptions, ProcessResult } from './spawn.ts';

/**
 * Node implementation of `runProcess`.
 *
 * ADR 0005 flagged `process/spawn.ts` as the risky part of a Node port —
 * concurrent pipe draining and process-group kill are load-bearing and
 * explicitly tested — so the Bun path is left EXACTLY as it was and this is a
 * separate, narrower implementation used only when `Bun` is absent.
 *
 * It preserves the properties the Bun version guarantees:
 *   - argv goes to execve directly; no shell is ever involved,
 *   - stdout/stderr are bounded, and exceeding the cap stops the read instead
 *     of buffering without limit,
 *   - a timeout kills the whole process group, not just the direct child,
 *   - a failure to START is E_UNAVAILABLE (the engine is missing), which is a
 *     different thing from a non-zero exit (the engine ran and refused).
 */
export async function runProcessNode(opts: RunProcessOptions): Promise<ProcessResult> {
  const maxBytes = opts.maxOutputBytes ?? 8 * 1024 * 1024;
  const timeoutMs = opts.timeoutMs ?? 30 * 60_000;
  const started = Date.now();

  return await new Promise<ProcessResult>((resolve, reject) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(opts.argv[0]!, opts.argv.slice(1), {
        cwd: opts.cwd,
        env: opts.env as NodeJS.ProcessEnv | undefined,
        stdio: [opts.stdin !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
        // detached so the whole group can be signalled on timeout.
        detached: process.platform !== 'win32',
      });
    } catch (err) {
      reject(new LaimaError('E_UNAVAILABLE', `cannot start "${opts.argv[0]}": ${(err as Error).message}`, {
        hint: 'Check that the engine binary is installed and executable. laima does not install engines implicitly.',
        details: { argv: opts.argv },
      }));
      return;
    }

    let out = ''; let err = '';
    let outBytes = 0; let errBytes = 0;
    let stdoutTruncated = false; let stderrTruncated = false;
    let timedOut = false; let cancelled = false;

    child.stdout?.on('data', (c: Buffer) => {
      if (outBytes >= maxBytes) { stdoutTruncated = true; return; }
      const room = maxBytes - outBytes;
      if (c.length > room) { out += c.subarray(0, room).toString(); stdoutTruncated = true; }
      else { out += c.toString(); }
      outBytes += c.length;
      opts.onStdout?.(c.toString());
    });
    child.stderr?.on('data', (c: Buffer) => {
      if (errBytes >= maxBytes) { stderrTruncated = true; return; }
      const room = maxBytes - errBytes;
      if (c.length > room) { err += c.subarray(0, room).toString(); stderrTruncated = true; }
      else { err += c.toString(); }
      errBytes += c.length;
      opts.onStderr?.(c.toString());
    });

    if (opts.stdin !== undefined && child.stdin) {
      child.stdin.write(opts.stdin);
      child.stdin.end();
    }

    const killGroup = (sig: NodeJS.Signals): void => {
      try { child.kill(sig); } catch { /* already gone */ }
      if (process.platform !== 'win32' && child.pid) {
        try { process.kill(-child.pid, sig); } catch { /* no group */ }
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killGroup('SIGTERM');
      setTimeout(() => killGroup('SIGKILL'), 5_000).unref?.();
    }, timeoutMs);

    const onAbort = (): void => { cancelled = true; killGroup('SIGTERM'); };
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    child.on('error', (e: Error) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      reject(new LaimaError('E_UNAVAILABLE', `cannot start "${opts.argv[0]}": ${e.message}`, {
        hint: 'Check that the engine binary is installed and executable.',
        details: { argv: opts.argv },
      }));
    });

    child.on('close', (code: number | null) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      resolve({
        code: code ?? -1,
        stdout: out,
        stderr: err,
        durationMs: Date.now() - started,
        timedOut,
        cancelled,
        stdoutTruncated,
        stderrTruncated,
      });
    });
  });
}
