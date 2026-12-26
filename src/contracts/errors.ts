import { type ErrorCode, type StructuredError, type ExitCode, ERROR_EXIT_MAP, EXIT } from './types.ts';

/**
 * Cross-realm brand. `Symbol.for` resolves through the GLOBAL registry, so
 * two copies of this module — which `bun build --target node` really does
 * emit — agree on the same symbol and recognise each other's errors.
 */
const LAIMA_ERROR_BRAND = Symbol.for('laima.error');

/**
 * The only error type that crosses the CLI boundary. Anything else is a bug and
 * is reported as E_EXECUTION_FAILED with the original message preserved.
 */
export class LaimaError extends Error {
  readonly code: ErrorCode;
  readonly hint?: string;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message: string,
    opts: { hint?: string; retryable?: boolean; details?: Record<string, unknown> } = {},
  ) {
    super(message);
    this.name = 'LaimaError';
    // Non-enumerable: a brand must not appear in JSON output.
    Object.defineProperty(this, LAIMA_ERROR_BRAND, { value: true, enumerable: false });
    this.code = code;
    this.hint = opts.hint;
    this.retryable = opts.retryable ?? false;
    this.details = opts.details;
  }

  toStructured(): StructuredError {
    const out: StructuredError = {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
    };
    if (this.hint) out.hint = this.hint;
    if (this.details) out.details = this.details;
    return out;
  }

  get exitCode(): ExitCode {
    return ERROR_EXIT_MAP[this.code];
  }
}

/**
 * Is this a LaimaError, even one built by a DIFFERENT copy of this module?
 *
 * 🔴 `instanceof` alone is not enough. `bun build --target node` emits this
 * module twice (measured: 2 `class LaimaError` in the node bundle, 1 with
 * --target bun), so an error thrown deep in the graph failed `instanceof`
 * against the copy the CLI boundary holds. It then fell through to the
 * generic "any code starting with E" branch and a deliberate E_UNAVAILABLE
 * was relabelled **E_IO with its hint dropped** — in the bundle only, which
 * is why the source-run suite never saw it.
 *
 * Brand-checking the shape is duplication-proof. The marker property is
 * non-enumerable so it never leaks into JSON output.
 */
export function isLaimaError(err: unknown): err is LaimaError {
  if (err instanceof LaimaError) return true;
  return typeof err === 'object' && err !== null
    && (err as { [LAIMA_ERROR_BRAND]?: boolean })[LAIMA_ERROR_BRAND] === true;
}

export function toLaimaError(err: unknown): LaimaError {
  if (isLaimaError(err)) return err;
  if (err instanceof Error) {
    // Map common Node/Bun fs errors to stable laima codes.
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return new LaimaError('E_NOT_FOUND', err.message);
    if (code === 'EACCES' || code === 'EPERM') {
      return new LaimaError('E_IO', err.message, { hint: 'Check filesystem permissions.' });
    }
    if (code && code.startsWith('E')) return new LaimaError('E_IO', err.message);
    return new LaimaError('E_EXECUTION_FAILED', err.message);
  }
  return new LaimaError('E_EXECUTION_FAILED', String(err));
}

export function exitCodeFor(err: unknown): ExitCode {
  // Brand check, not `instanceof`: with two copies of this module in a node
  // bundle, instanceof failed here too and turned exit 3 (unavailable) into
  // exit 6 (execution failed) — the error TEXT matched, only the exit code
  // diverged, which is exactly the kind of mismatch a script would act on.
  if (isLaimaError(err)) return ERROR_EXIT_MAP[err.code] ?? EXIT.EXECUTION_FAILURE;
  return EXIT.EXECUTION_FAILURE;
}
