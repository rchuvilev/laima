import type { Envelope, LaimaEvent, StructuredError } from '../contracts/types.ts';
import { LaimaError } from '../contracts/errors.ts';

export const FORMATS = ['text', 'json', 'jsonl'] as const;
export type Format = (typeof FORMATS)[number];

export function parseFormat(value: string | undefined): Format {
  if (value === undefined) return 'text';
  if ((FORMATS as readonly string[]).includes(value)) return value as Format;
  throw new LaimaError('E_INVALID_ARGUMENT', `unknown --format "${value}"`, {
    hint: `Supported: ${FORMATS.join(', ')}`,
  });
}

/**
 * Output writer (C02).
 *
 * Contract enforced here and tested in tests/contract/cli.test.ts:
 *  - `json`  → EXACTLY ONE envelope object on stdout.
 *  - `jsonl` → one event per line on stdout, nothing else.
 *  - diagnostics, progress and human chatter go to STDERR always, so stdout
 *    stays machine-parseable.
 *  - no ANSI escapes in machine formats.
 */
export class Output {
  constructor(
    readonly format: Format,
    private readonly stdout: (s: string) => void = (s) => { process.stdout.write(s); },
    private readonly stderr: (s: string) => void = (s) => { process.stderr.write(s); },
  ) {}

  get isMachine(): boolean {
    return this.format !== 'text';
  }

  /** Human-facing text. Suppressed entirely in machine formats. */
  info(message: string): void {
    if (this.format === 'text') this.stdout(`${message}\n`);
  }

  /** Diagnostics. Always stderr, never stdout, in every format. */
  diag(message: string): void {
    this.stderr(`${message}\n`);
  }

  event(event: LaimaEvent): void {
    if (this.format === 'jsonl') {
      this.stdout(`${JSON.stringify(event)}\n`);
    } else if (this.format === 'text') {
      this.stderr(`${formatEventText(event)}\n`);
    }
    // In `json` mode events are suppressed: the single envelope is the output.
  }

  result<T>(command: string, data: T, opts: { text?: () => string; warnings?: string[] } = {}): void {
    if (this.format === 'json') {
      const env: Envelope<T> = {
        ok: true, command, data,
        ...(opts.warnings && opts.warnings.length > 0 ? { warnings: opts.warnings } : {}),
      };
      this.stdout(`${JSON.stringify(env, null, 2)}\n`);
      return;
    }
    if (this.format === 'jsonl') {
      this.stdout(`${JSON.stringify({
        v: 1, seq: Number.MAX_SAFE_INTEGER, ts: new Date().toISOString(),
        event: 'request.result', data: data as Record<string, unknown>,
      })}\n`);
      return;
    }
    for (const w of opts.warnings ?? []) this.diag(`warning: ${w}`);
    this.stdout(`${opts.text ? opts.text() : JSON.stringify(data, null, 2)}\n`);
  }

  error(command: string, error: StructuredError): void {
    if (this.format === 'json') {
      const env: Envelope<never> = { ok: false, command, error };
      this.stdout(`${JSON.stringify(env, null, 2)}\n`);
      return;
    }
    if (this.format === 'jsonl') {
      this.stdout(`${JSON.stringify({
        v: 1, seq: Number.MAX_SAFE_INTEGER, ts: new Date().toISOString(),
        event: 'request.error', data: error as unknown as Record<string, unknown>,
      })}\n`);
      return;
    }
    this.stderr(`error [${error.code}]: ${error.message}\n`);
    if (error.hint) this.stderr(`  hint: ${error.hint}\n`);
    if (error.retryable) this.stderr('  this error is retryable\n');
  }
}

function formatEventText(event: LaimaEvent): string {
  const d = event.data as Record<string, unknown>;
  switch (event.event) {
    case 'run.started': return `  run ${event.runId} started (recipe ${String(d.recipeId)}, ${String(d.files)} file(s))`;
    case 'run.completed': return `  run ${event.runId} completed: ${String(d.artifacts)} artifact(s) -> ${String(d.outputDirectory)}`;
    case 'run.failed': return `  run ${event.runId} FAILED`;
    case 'run.cancelled': return `  run ${event.runId} cancelled`;
    case 'artifact.created': return `  + ${String(d.path)} (${String(d.bytes)} bytes)`;
    case 'inference.progress':
      // Unknown total stays unknown. No invented percentage.
      return d.indeterminate
        ? `  ${String(d.done)} ${String(d.unit)} (total unknown)`
        : `  ${String(d.done)}/${String(d.total)} ${String(d.unit)}`;
    case 'inference.started': return `  inference started (${String(d.files)} file(s))`;
    // 🔴 'log' fell through to the default and printed the literal word
    // "log", dropping the message — which is how the cost warning for an
    // agent run and the ETA for a 12-minute upscale both reached nobody.
    case 'log': {
      const level = String(d.level ?? 'info');
      const mark = level === 'warn' ? '!' : level === 'error' ? 'x' : '-';
      return `  ${mark} ${String(d.message ?? '')}`;
    }
    default: return `  ${event.event}`;
  }
}

export function table(rows: Record<string, string>[], columns: string[]): string {
  if (rows.length === 0) return '(none)';
  const widths = columns.map((c) => Math.max(c.length, ...rows.map((r) => (r[c] ?? '').length)));
  const header = columns.map((c, i) => c.toUpperCase().padEnd(widths[i]!)).join('  ');
  const sep = columns.map((_, i) => '-'.repeat(widths[i]!)).join('  ');
  const body = rows.map((r) => columns.map((c, i) => (r[c] ?? '').padEnd(widths[i]!)).join('  '));
  return [header, sep, ...body].join('\n');
}
