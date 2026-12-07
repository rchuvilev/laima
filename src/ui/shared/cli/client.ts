import { JsonlParser } from '../../../contracts/jsonl.ts';
import type { LaimaEvent, StructuredError } from '../../../contracts/types.ts';
import { shellJoin } from './argv.ts';

/**
 * The GUI's only channel to the domain (ARCHITECTURE.md §4).
 *
 * ONE long-lived process is spawned with a CONSTANT command string:
 *
 *     <quoted trusted launcher> request --stdin --format jsonl
 *
 * Everything the user types travels afterwards as JSON on stdin. The command
 * string never varies with user input, which is the only way to use
 * `os.spawnProcess` — it takes a string the OS shell will parse — without
 * opening a shell-injection hole.
 *
 * Listeners are registered BEFORE the first spawn and chunks arriving for a
 * process id we have not finished recording are buffered, because the
 * `spawnedProcess` event can fire before `spawnProcess()` resolves.
 */

interface SpawnedProcess { id: number; pid: number }

interface NeutralinoApi {
  init(): void;
  os: {
    spawnProcess(command: string, cwd?: string): Promise<SpawnedProcess>;
    updateSpawnedProcess(id: number, event: string, data?: unknown): Promise<void>;
    getEnv(key: string): Promise<string>;
    showFolderDialog(title: string, options?: { defaultPath?: string }): Promise<string>;
    open(url: string): Promise<void>;
  };
  filesystem: {
    getStats(path: string): Promise<{ size: number; isFile: boolean; isDirectory: boolean }>;
    readFile(path: string): Promise<string>;
  };
  events: {
    on(event: string, handler: (e: CustomEvent<unknown>) => void): Promise<unknown>;
  };
  window: { setTitle(title: string): Promise<void> };
  app: { exit(code?: number): Promise<void> };
}

declare global {
  // eslint-disable-next-line no-var
  var Neutralino: NeutralinoApi | undefined;
  var NL_PATH: string | undefined;
  var NL_OS: string | undefined;
  var NL_CWD: string | undefined;
  var NL_ARGS: string[] | undefined;
}

export class TransportError extends Error {
  constructor(readonly structured: StructuredError) {
    super(structured.message);
    this.name = 'TransportError';
  }
}

interface Pending {
  resolve(value: unknown): void;
  reject(error: TransportError): void;
  onEvent?(e: LaimaEvent): void;
}

export interface ClientStatus {
  launcher: string[];
  commandLine: string;
  connected: boolean;
  pid: number | null;
  note: string;
}

const EXIT_CODE_HINTS: Record<number, string> = {
  2: 'invalid arguments or schema',
  3: 'unavailable or incompatible',
  4: 'approval required',
  5: 'install failure',
  6: 'execution failure',
  7: 'conflict',
  8: 'I/O failure',
  130: 'cancelled',
};

export class LaimaClient {
  private proc: SpawnedProcess | null = null;
  private starting: Promise<void> | null = null;
  private readonly pending = new Map<string, Pending>();
  private readonly parser = new JsonlParser();
  /** Chunks that arrived before `this.proc` was assigned, keyed by process id. */
  private readonly early = new Map<number, string[]>();
  private counter = 0;
  private launcher: string[] = [];
  private note = 'not started';
  private readonly diagnostics: string[] = [];
  private listening = false;

  constructor(private readonly onDiagnostic?: (line: string) => void) {}

  get status(): ClientStatus {
    return {
      launcher: this.launcher,
      commandLine: this.launcher.length > 0 ? `${shellJoin(this.launcher)} request --stdin --format jsonl` : '(not resolved)',
      connected: this.proc !== null,
      pid: this.proc?.pid ?? null,
      note: this.note,
    };
  }

  /** The last few stderr lines from the CLI, for the status bar. */
  get recentDiagnostics(): string[] { return [...this.diagnostics]; }

  /**
   * Sends one request and resolves with the `request.result` payload, or
   * rejects with the `request.error` payload. Intermediate events (run
   * progress, artifacts, logs) are delivered to `onEvent`.
   */
  async send(argv: string[], onEvent?: (e: LaimaEvent) => void): Promise<unknown> {
    await this.ensureStarted();
    const id = `q${++this.counter}`;
    const promise = new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, ...(onEvent ? { onEvent } : {}) });
    });
    await this.write({ id, argv });
    return promise;
  }

  /** Requests cancellation of an in-flight request id. */
  async cancel(requestId: string): Promise<void> {
    if (!this.proc) return;
    await this.write({ id: `c${++this.counter}`, cancel: requestId });
  }

  /** The id the NEXT send() will use — so a caller can cancel it. */
  peekNextId(): string { return `q${this.counter + 1}`; }

  private async write(payload: unknown): Promise<void> {
    const neu = requireNeutralino();
    if (!this.proc) throw new TransportError(offline('the CLI transport is not running'));
    await neu.os.updateSpawnedProcess(this.proc.id, 'stdIn', `${JSON.stringify(payload)}\n`);
  }

  private async ensureStarted(): Promise<void> {
    if (this.proc) return;
    this.starting ??= this.start().finally(() => { this.starting = null; });
    return this.starting;
  }

  private async start(): Promise<void> {
    const neu = requireNeutralino();

    if (globalThis.NL_OS === 'Windows') {
      // POSIX single-quoting is wrong for cmd.exe, and a half-correct quoter
      // around a process launch is worse than an honest refusal.
      this.note = 'Windows is not supported yet: the launcher is quoted for POSIX shells only.';
      throw new TransportError({
        code: 'E_UNAVAILABLE',
        message: 'the GUI transport does not support Windows yet',
        hint: 'The launcher path is quoted for POSIX shells. Use the CLI directly on Windows.',
        retryable: false,
      });
    }

    this.launcher = await resolveLauncher(neu);
    const command = `${shellJoin(this.launcher)} request --stdin --format jsonl`;

    // Registered BEFORE spawn, and only once: the event can fire before
    // spawnProcess() resolves.
    if (!this.listening) {
      await neu.events.on('spawnedProcess', (evt) => {
        const detail = evt.detail as { id: number; action: string; data: unknown };
        this.onProcessEvent(detail);
      });
      this.listening = true;
    }

    const proc = await neu.os.spawnProcess(command);
    this.proc = proc;
    this.note = `running as pid ${proc.pid}`;

    // Drain anything that arrived while spawnProcess() was still resolving.
    const buffered = this.early.get(proc.id);
    if (buffered) {
      this.early.delete(proc.id);
      for (const chunk of buffered) this.ingest(chunk);
    }
  }

  private onProcessEvent(detail: { id: number; action: string; data: unknown }): void {
    if (this.proc === null) {
      // Buffer by process id until we know which process is ours.
      if (detail.action === 'stdOut' && typeof detail.data === 'string') {
        const list = this.early.get(detail.id) ?? [];
        list.push(detail.data);
        this.early.set(detail.id, list);
      }
      return;
    }
    if (detail.id !== this.proc.id) return;

    switch (detail.action) {
      case 'stdOut':
        if (typeof detail.data === 'string') this.ingest(detail.data);
        break;
      case 'stdErr':
        if (typeof detail.data === 'string') this.diagnose(detail.data);
        break;
      case 'exit':
        this.onExit(Number(detail.data));
        break;
      default:
        break;
    }
  }

  private ingest(chunk: string): void {
    for (const event of this.parser.push(chunk)) this.dispatch(event);
    if (this.parser.malformedCount > 0) {
      // A stream we cannot parse is a reported failure, never a silent empty
      // success. Surfaced once per malformed line via the diagnostics channel.
      const sample = this.parser.malformed.pop();
      if (sample !== undefined) this.diagnose(`unparseable line from the CLI: ${sample.slice(0, 200)}`);
    }
  }

  private dispatch(event: LaimaEvent): void {
    const id = event.requestId;
    if (id === undefined) return;
    const waiter = this.pending.get(id);
    if (!waiter) return;

    if (event.event === 'request.result') {
      this.pending.delete(id);
      waiter.resolve(event.data);
      return;
    }
    if (event.event === 'request.error') {
      this.pending.delete(id);
      waiter.reject(new TransportError(event.data as unknown as StructuredError));
      return;
    }
    waiter.onEvent?.(event);
  }

  private diagnose(text: string): void {
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.length === 0) continue;
      this.diagnostics.push(trimmed);
      // Bounded: the status bar shows a tail, not a transcript.
      if (this.diagnostics.length > 200) this.diagnostics.shift();
      this.onDiagnostic?.(trimmed);
    }
  }

  private onExit(code: number): void {
    this.proc = null;
    const hint = EXIT_CODE_HINTS[code];
    this.note = `the CLI transport exited with code ${code}${hint ? ` (${hint})` : ''}`;
    const error = new TransportError(offline(this.note));
    for (const [id, waiter] of this.pending) {
      this.pending.delete(id);
      waiter.reject(error);
    }
  }
}

function offline(message: string): StructuredError {
  return {
    code: 'E_UNAVAILABLE',
    message,
    hint: 'The GUI cannot work without the laima CLI. Check the launcher path in the status bar.',
    retryable: true,
  };
}

export function requireNeutralino(): NeutralinoApi {
  const neu = globalThis.Neutralino;
  if (!neu) {
    throw new TransportError({
      code: 'E_UNAVAILABLE',
      message: 'this page is not running inside the Neutralino shell',
      hint: 'Start it with `npm run dev:ui` (neu run), not by opening ui/index.html in a browser.',
      retryable: false,
    });
  }
  return neu;
}

/**
 * Resolves the TRUSTED launcher argv, most explicit first. The result is the
 * only variable part of the command string, and it is shell-quoted before use.
 */
async function resolveLauncher(neu: NeutralinoApi): Promise<string[]> {
  // 1. An explicit override, for development against a checkout elsewhere.
  const override = await neu.os.getEnv('LAIMA_CLI').catch(() => '');
  if (override && override.trim().length > 0) return override.trim().split(' ').filter(Boolean);

  const root = globalThis.NL_PATH ?? globalThis.NL_CWD ?? '.';

  // 2. A packaged single-file binary next to the app.
  const packaged = `${root}/laima`;
  const stats = await neu.filesystem.getStats(packaged).catch(() => null);
  if (stats?.isFile) return [packaged];

  // 3. A checkout: run the real CLI entrypoint under Bun.
  return ['bun', 'run', `${root}/src/cli/index.ts`];
}
