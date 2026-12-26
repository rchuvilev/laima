import { LaimaError } from '../../contracts/errors.ts';

/**
 * Subprocess manager (R01, R02).
 *
 * Invariants, all testable:
 *  - argv ARRAY only. There is no code path that builds a shell string from
 *    recipe data or user text. `shell` is never enabled.
 *  - Minimal environment: only an explicit allowlist is inherited.
 *  - stdout and stderr are drained concurrently with a hard byte cap, so a
 *    chatty engine can neither deadlock the pipe nor exhaust memory.
 *  - Timeout and cancellation terminate the process GROUP, not just the direct
 *    child, so spawned descendants do not survive.
 */

export interface RunProcessOptions {
  argv: string[];
  cwd?: string;
  /** Extra variables added on top of the minimal inherited set. */
  env?: Record<string, string>;
  stdin?: string | Uint8Array;
  timeoutMs?: number;
  /** Hard cap per stream. Output beyond this is dropped and flagged. */
  maxOutputBytes?: number;
  signal?: AbortSignal;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
}

export interface ProcessResult {
  code: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  cancelled: boolean;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
}

export const DEFAULT_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
export const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;

/**
 * Variables an engine legitimately needs. Everything else — tokens, API keys,
 * credentials — is deliberately NOT forwarded (S03).
 */
const ENV_ALLOWLIST = [
  'PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'TZ',
  'SystemRoot', 'COMSPEC', 'PATHEXT', 'USERPROFILE',
  'CUDA_VISIBLE_DEVICES', 'GGML_METAL_PATH_RESOURCES', 'VK_ICD_FILENAMES',
];

export function minimalEnv(extra: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of ENV_ALLOWLIST) {
    const value = process.env[key];
    if (value !== undefined) out[key] = value;
  }
  return { ...out, ...extra };
}

class BoundedBuffer {
  private parts: string[] = [];
  private size = 0;
  truncated = false;
  constructor(private readonly limit: number) {}

  push(chunk: string): void {
    if (this.truncated) return;
    const remaining = this.limit - this.size;
    if (chunk.length >= remaining) {
      this.parts.push(chunk.slice(0, Math.max(0, remaining)));
      this.size = this.limit;
      this.truncated = true;
      return;
    }
    this.parts.push(chunk);
    this.size += chunk.length;
  }

  toString(): string {
    return this.parts.join('') + (this.truncated ? '\n[laima: output truncated at the configured limit]' : '');
  }
}

export async function runProcess(opts: RunProcessOptions): Promise<ProcessResult> {
  if (opts.argv.length === 0) {
    throw new LaimaError('E_INVALID_ARGUMENT', 'argv must not be empty');
  }
  for (const arg of opts.argv) {
    if (typeof arg !== 'string') {
      throw new LaimaError('E_INVALID_ARGUMENT', 'every argv element must be a string');
    }
  }

  // The Bun path below is deliberately untouched: ADR 0005 identified its
  // concurrent pipe draining and process-group kill as the risky part of a
  // Node port, and it is explicitly tested. Node gets a separate narrower
  // implementation rather than a rewrite of this one.
  if (typeof (globalThis as { Bun?: unknown }).Bun === 'undefined') {
    const { runProcessNode } = await import('./spawn-node.ts');
    return runProcessNode(opts);
  }

  const maxBytes = opts.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const started = Date.now();

  let proc: Bun.Subprocess<'pipe', 'pipe', 'pipe'>;
  try {
    proc = Bun.spawn({
      cmd: opts.argv,
      cwd: opts.cwd,
      env: minimalEnv(opts.env),
      stdin: opts.stdin !== undefined ? 'pipe' : 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      // No `shell` option is set anywhere: argv is passed to execve directly.
    }) as Bun.Subprocess<'pipe', 'pipe', 'pipe'>;
  } catch (err) {
    const message = (err as Error).message;
    throw new LaimaError('E_UNAVAILABLE', `cannot start "${opts.argv[0]}": ${message}`, {
      hint: 'Check that the engine binary is installed and executable. laima does not install engines implicitly.',
      details: { argv: opts.argv },
    });
  }

  if (opts.stdin !== undefined && proc.stdin) {
    const writer = proc.stdin as unknown as { write(c: Uint8Array | string): void; end(): void };
    writer.write(opts.stdin);
    writer.end();
  }

  const stdoutBuf = new BoundedBuffer(maxBytes);
  const stderrBuf = new BoundedBuffer(maxBytes);
  let timedOut = false;
  let cancelled = false;

  const kill = (): void => {
    // Terminate the whole tree: SIGTERM first, then SIGKILL after a grace period.
    killTree(proc);
  };

  const timer = timeoutMs > 0 ? setTimeout(() => { timedOut = true; kill(); }, timeoutMs) : null;
  const onAbort = (): void => { cancelled = true; kill(); };
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  if (opts.signal?.aborted) onAbort();

  // Both pipes are drained CONCURRENTLY. Reading them in sequence is the
  // classic deadlock: a child filling stderr blocks while we wait on stdout.
  const [, , code] = await Promise.all([
    drain(proc.stdout, stdoutBuf, opts.onStdout),
    drain(proc.stderr, stderrBuf, opts.onStderr),
    proc.exited,
  ]);

  if (timer) clearTimeout(timer);
  opts.signal?.removeEventListener('abort', onAbort);

  return {
    code: typeof code === 'number' ? code : -1,
    stdout: stdoutBuf.toString(),
    stderr: stderrBuf.toString(),
    durationMs: Date.now() - started,
    timedOut,
    cancelled,
    stdoutTruncated: stdoutBuf.truncated,
    stderrTruncated: stderrBuf.truncated,
  };
}

async function drain(
  stream: ReadableStream<Uint8Array> | undefined,
  buf: BoundedBuffer,
  onChunk?: (chunk: string) => void,
): Promise<void> {
  if (!stream) return;
  const decoder = new TextDecoder('utf-8');
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      // `stream: true` keeps multi-byte characters intact across chunk boundaries.
      const text = decoder.decode(value, { stream: true });
      if (text.length === 0) continue;
      buf.push(text);
      onChunk?.(text);
    }
    const tail = decoder.decode();
    if (tail.length > 0) { buf.push(tail); onChunk?.(tail); }
  } finally {
    reader.releaseLock();
  }
}

export function killTree(proc: { pid: number; kill(sig?: number | NodeJS.Signals): void; killed: boolean }): void {
  // Bun.spawn does not detach by default, so the child shares our process group.
  // Signal the child directly, then escalate. On POSIX we also try the negative
  // pid (process group) so descendants the engine spawned are reaped too.
  try { proc.kill('SIGTERM'); } catch { /* already gone */ }
  if (process.platform !== 'win32') {
    try { process.kill(-proc.pid, 'SIGTERM'); } catch { /* no group or no permission */ }
  }
  setTimeout(() => {
    try { if (!proc.killed) proc.kill('SIGKILL'); } catch { /* already gone */ }
    if (process.platform !== 'win32') {
      try { process.kill(-proc.pid, 'SIGKILL'); } catch { /* no group */ }
    }
  }, 3000).unref?.();
}
