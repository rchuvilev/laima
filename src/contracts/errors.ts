import { type ErrorCode, type StructuredError, type ExitCode, ERROR_EXIT_MAP, EXIT } from './types.ts';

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

export function toLaimaError(err: unknown): LaimaError {
  if (err instanceof LaimaError) return err;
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
  if (err instanceof LaimaError) return err.exitCode;
  return EXIT.EXECUTION_FAILURE;
}
