import { join, isAbsolute } from 'node:path';
import { runtimeVersion, file, write as writeFile, which as whichBin } from '../runtime-compat.ts';
import type { Adapter, ExecuteContext, PrepareResult } from './adapter.ts';
import { registerAdapter } from './adapter.ts';
import { ensureDir } from '../fsx.ts';
import { resolveWithin } from '../paths.ts';
import { runProcess } from '../process/spawn.ts';
import { LineSplitter } from '../../contracts/jsonl.ts';
import { LaimaError } from '../../contracts/errors.ts';

/**
 * Script adapter: a step whose "model" is a Bun script the user wrote.
 *
 * This is the one adapter that runs code laima did not write, so it is also
 * the one with an explicit trust gate. ARCHITECTURE.md §5 is unambiguous:
 * "Optional custom script support requires separate trust grant". Two
 * independent defences, both tested:
 *
 *  1. `--allow-script` must be passed. A project.json is untrusted data that
 *     may arrive by download or clone — opening it must never be sufficient to
 *     execute the code it names.
 *  2. The script path must resolve INSIDE the project root, lexically and
 *     after realpath, so a crafted project cannot point at
 *     `../../../../etc/something` or at a symlink escaping the project.
 *
 * The script is still spawned argv-only. Nothing the user types becomes part
 * of a command string; the job description travels as JSON on stdin.
 */

/** The JSON object written to the script's stdin. */
export interface ScriptJob {
  /** Protocol version, so a script can refuse a shape it does not understand. */
  v: 1;
  /** Absolute paths of the selected input files, in deterministic scan order. */
  inputs: { path: string; relativePath: string; bytes: number; mimeType: string; modality: string }[];
  /** Absolute paths of upstream artifacts when the step reads from another step. */
  upstream: { path: string; portId: string; mimeType: string }[];
  /** The ONLY directory the script may write to. */
  outputDir: string;
  /** Validated against the recipe's parameter schema before it gets here. */
  parameters: Record<string, unknown>;
  instructions: string | null;
  mode: string;
  projectRoot: string;
}

const SCRIPT_TIMEOUT_MS = 60 * 60 * 1000;

export const bunScriptAdapter: Adapter = {
  id: 'bun-script',

  async probe() {
    // laima itself runs on Bun, so the runtime is present by construction.
    // Resolving it explicitly still matters: the child is spawned with an
    // absolute path, never by searching PATH at exec time.
    const path = bunPath();
    return path
      ? { available: true, version: runtimeVersion(), reason: null }
      : { available: false, version: null, reason: 'the Bun runtime could not be located' };
  },

  async prepare(ctx: ExecuteContext): Promise<PrepareResult> {
    if (!ctx.allowScript) {
      return {
        ready: false,
        reason: 'a script step runs code from this project, which needs an explicit trust grant (--allow-script)',
        missingDependencies: ['--allow-script'],
      };
    }
    // A bad path or a missing file is NOT "approval required" — it has its own
    // code and is allowed to propagate, so the user is told what is actually
    // wrong instead of being asked to approve something.
    const script = resolveScript(ctx);
    if (!(await file(script).exists())) {
      throw new LaimaError('E_NOT_FOUND', `script not found: ${script}`, {
        hint: 'The "script" parameter is a path relative to the project root.',
      });
    }
    return { ready: true };
  },

  async execute(ctx: ExecuteContext): Promise<void> {
    // Defence in depth: prepare() already refused, but execute() must never
    // rely on a caller having asked first.
    if (!ctx.allowScript) {
      throw new LaimaError('E_APPROVAL_REQUIRED', 'script steps require --allow-script', {
        hint: 'A project file is untrusted data. Review the script, then re-run with --allow-script.',
      });
    }
    const bun = bunPath();
    if (!bun) throw new LaimaError('E_UNAVAILABLE', 'the Bun runtime could not be located');

    const script = resolveScript(ctx);
    await ensureDir(ctx.stagingDir);

    const job: ScriptJob = {
      v: 1,
      inputs: ctx.files.map((f) => ({
        path: f.absolutePath,
        relativePath: f.relativePath,
        bytes: f.bytes,
        mimeType: f.mimeType,
        modality: f.modality,
      })),
      upstream: ctx.upstream.map((a) => ({
        path: join(ctx.projectRoot, a.relativePath),
        portId: a.portId,
        mimeType: a.mimeType,
      })),
      outputDir: ctx.stagingDir,
      parameters: ctx.parameters,
      instructions: ctx.instructions ?? null,
      mode: ctx.mode,
      projectRoot: ctx.projectRoot,
    };

    ctx.events.emit('inference.started', { recipeId: ctx.recipe.id, files: ctx.files.length, script });

    // Progress is OPTIONAL: a script may print JSONL progress lines, and
    // anything else it prints is forwarded as a log event rather than parsed.
    const splitter = new LineSplitter();
    const consume = (chunk: string): void => {
      for (const line of splitter.push(chunk)) {
        const trimmed = line.trim();
        if (trimmed.length === 0) continue;
        if (trimmed.startsWith('{')) {
          try {
            const obj = JSON.parse(trimmed) as { event?: string; done?: number; total?: number | null; unit?: string; message?: string };
            if (obj.event === 'progress' && typeof obj.done === 'number') {
              ctx.events.progress(obj.unit ?? 'items', obj.done, typeof obj.total === 'number' ? obj.total : null);
              continue;
            }
          } catch {
            // Not a progress line; fall through and log it verbatim.
          }
        }
        ctx.events.emit('log', { level: 'info', message: trimmed.slice(0, 2000) });
      }
    };

    const result = await runProcess({
      argv: [bun, 'run', script],
      cwd: ctx.stagingDir,
      stdin: `${JSON.stringify(job)}\n`,
      signal: ctx.signal,
      timeoutMs: SCRIPT_TIMEOUT_MS,
      env: {
        // The script is told where to write, so it never has to guess.
        LAIMA_OUTPUT_DIR: ctx.stagingDir,
        LAIMA_PROJECT_ROOT: ctx.projectRoot,
      },
      onStdout: consume,
      onStderr: (chunk) => {
        ctx.events.emit('log', { level: 'warn', message: chunk.trim().slice(0, 2000) });
      },
    });

    if (result.cancelled) throw new LaimaError('E_CANCELLED', 'script cancelled');
    if (result.timedOut) {
      throw new LaimaError('E_EXECUTION_FAILED', `script timed out after ${SCRIPT_TIMEOUT_MS / 1000}s`, { retryable: true });
    }
    if (result.code !== 0) {
      throw new LaimaError('E_EXECUTION_FAILED', `script exited ${result.code}`, {
        hint: lastLines(result.stderr, 8) || 'The script wrote nothing to stderr.',
        details: { exitCode: result.code, script },
      });
    }
    // Producing no artifact is a failure, raised by the runner (E_OUTPUT_MISSING).
  },
};

/**
 * Resolves the `script` parameter against the project root, refusing anything
 * that escapes it. Absolute paths are accepted only when they are inside the
 * project; a script elsewhere on disk is rejected with a specific message
 * rather than silently resolved.
 */
function resolveScript(ctx: ExecuteContext): string {
  const raw = ctx.parameters.script;
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new LaimaError('E_SCHEMA_INVALID', 'the "script" parameter is required for a script step', {
      hint: 'Set it to a path inside the project, e.g. scripts/transform.ts',
    });
  }
  const candidate = isAbsolute(raw) ? raw : join(ctx.projectRoot, raw);
  try {
    return resolveWithin(ctx.projectRoot, candidate);
  } catch {
    throw new LaimaError('E_PATH_FORBIDDEN', `the script must live inside the project: ${raw}`, {
      hint: 'Copy the script into the project directory. laima will not execute code from outside it.',
    });
  }
}

function bunPath(): string | null {
  // process.execPath is the running Bun binary; Bun.which is the fallback for
  // an embedded/compiled build where execPath is the laima binary itself.
  const exec = process.execPath;
  if (exec && exec.endsWith('bun')) return exec;
  return whichBin('bun');
}

function lastLines(text: string, count: number): string {
  return text.trim().split('\n').slice(-count).join('\n');
}

registerAdapter(bunScriptAdapter);
