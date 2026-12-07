import type { CommandDef, CommandContext, Router } from '../router.ts';
import { extractGlobals } from '../router.ts';
import { parseArgs, bool } from '../args.ts';
import { Output } from '../output.ts';
import { LaimaError, toLaimaError } from '../../contracts/errors.ts';
import { LineSplitter } from '../../contracts/jsonl.ts';
import type { LaimaEvent, EventName } from '../../contracts/types.ts';

/**
 * Long-lived JSONL transport (ARCHITECTURE.md §4 "Transport and events").
 *
 * The GUI spawns ONE process with a CONSTANT command string:
 *
 *     <trusted laima path> request --stdin --format jsonl
 *
 * and then writes one JSON object per line to its stdin. User text — file
 * paths, globs, instructions, parameters — travels as JSON *data*, never as
 * part of a command string. That is the whole point: `os.spawnProcess` takes a
 * string, so the only safe design is one where the string never varies.
 *
 * Every request is dispatched through the SAME `Router` and the same command
 * objects as the public CLI. There is deliberately no second implementation of
 * any use case here; this file is a framing layer and nothing else.
 *
 * Protocol (one JSON object per line on stdin):
 *   {"id":"q1","argv":["project","inspect","--project","/path"]}
 *   {"id":"q2","cancel":"q1"}
 *
 * Replies (one JSON event per line on stdout):
 *   {"v":1,"requestId":"q1","seq":1,"ts":"…","event":"request.accepted","data":{…}}
 *   …zero or more run/step/inference/artifact events…
 *   {"v":1,"requestId":"q1","seq":N,"ts":"…","event":"request.result","data":{…}}
 *   or
 *   {"v":1,"requestId":"q1","seq":N,"ts":"…","event":"request.error","data":{code,message,hint,…}}
 *
 * Exactly one terminal event per request id, `seq` monotonic from 1 per
 * request. Requests execute one at a time (the run engine already allows one
 * heavy job per machine); cancels are honoured while a request is in flight.
 */

/** Longest id accepted, so a hostile line cannot bloat every event it tags. */
const MAX_ID_LENGTH = 128;
/** Upper bound on queued-but-not-started requests. */
const MAX_QUEUE_DEPTH = 256;

export interface RunRequest { kind: 'run'; id: string; argv: string[] }
export interface CancelRequest { kind: 'cancel'; id: string; target: string }
export type ParsedRequest = RunRequest | CancelRequest;

/**
 * Validates one line from the WebView. This is a trust boundary: the line is
 * untrusted input, so every field is checked rather than cast.
 */
export function parseRequestLine(line: string, fallbackId: string): ParsedRequest {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch (err) {
    throw new LaimaError('E_SCHEMA_INVALID', `request is not valid JSON: ${(err as Error).message}`, {
      hint: 'Write exactly one JSON object per line.',
    });
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LaimaError('E_SCHEMA_INVALID', 'request must be a JSON object');
  }
  const obj = value as Record<string, unknown>;

  const rawId = obj.id;
  if (rawId !== undefined && (typeof rawId !== 'string' || rawId.length === 0 || rawId.length > MAX_ID_LENGTH)) {
    throw new LaimaError('E_SCHEMA_INVALID', `"id" must be a string of 1..${MAX_ID_LENGTH} characters`);
  }
  const id = (rawId as string | undefined) ?? fallbackId;

  if (obj.cancel !== undefined) {
    if (typeof obj.cancel !== 'string' || obj.cancel.length === 0) {
      throw new LaimaError('E_SCHEMA_INVALID', '"cancel" must be the id of a request to cancel');
    }
    return { kind: 'cancel', id, target: obj.cancel };
  }

  const argv = obj.argv;
  if (!Array.isArray(argv) || argv.length === 0) {
    throw new LaimaError('E_SCHEMA_INVALID', '"argv" must be a non-empty array of strings', {
      hint: 'Arguments are passed as an argv array, never as a command string.',
    });
  }
  if (!argv.every((a) => typeof a === 'string')) {
    throw new LaimaError('E_SCHEMA_INVALID', 'every element of "argv" must be a string');
  }
  return { kind: 'run', id, argv: argv as string[] };
}

/**
 * Best-effort id recovery from a line that failed validation, so the error can
 * be addressed to the request that caused it.
 */
function idFromLine(line: string): string | null {
  try {
    const value = JSON.parse(line) as { id?: unknown };
    const id = value?.id;
    return typeof id === 'string' && id.length > 0 && id.length <= MAX_ID_LENGTH ? id : null;
  } catch {
    return null;
  }
}

/**
 * Built as a factory so the transport dispatches through the very same
 * `buildRouter()` the binary uses, without a module cycle between this file
 * and `cli/index.ts`.
 */
export function makeRequestCommand(buildRouter: () => Router, version: string): CommandDef {
  return {
    name: 'request',
    summary: 'Long-lived JSONL transport: one JSON request per stdin line (used by the GUI)',
    flags: {
      stdin: {
        type: 'boolean',
        describe: 'Read newline-delimited JSON requests from stdin (currently the only mode)',
        default: false,
      },
    },
    async run(ctx: CommandContext) {
      const args = parseArgs(ctx.argv, this.flags!);
      if (!bool(args, 'stdin')) {
        throw new LaimaError('E_INVALID_ARGUMENT', 'laima request requires --stdin', {
          hint: 'Usage: laima request --stdin --format jsonl',
        });
      }
      if (ctx.format !== 'jsonl') {
        throw new LaimaError('E_INVALID_ARGUMENT', `laima request speaks jsonl, not "${ctx.format}"`, {
          hint: 'Add --format jsonl. One envelope cannot describe a stream of requests.',
        });
      }

      const router = buildRouter();
      const queue: RunRequest[] = [];
      const inflight = new Map<string, AbortController>();
      let autoId = 0;
      let readerDone = false;
      let wake: (() => void) | null = null;

      const notify = (): void => { const w = wake; wake = null; w?.(); };

      /** Emits one protocol line, stamped with the request id and its own seq. */
      const emitter = (requestId: string): ((event: EventName, data: Record<string, unknown>, extra?: Partial<LaimaEvent>) => void) => {
        let seq = 0;
        return (event, data, extra = {}) => {
          ctx.out.event({ v: 1, ...extra, requestId, seq: ++seq, ts: new Date().toISOString(), event, data });
        };
      };

      /** For ids that have emitted nothing yet; a live request uses its own emit. */
      const fail = (requestId: string, err: unknown): void => {
        const laimaErr = toLaimaError(err);
        emitter(requestId)('request.error', laimaErr.toStructured() as unknown as Record<string, unknown>);
      };

      function handleLine(line: string): void {
        const fallbackId = `auto-${++autoId}`;
        let req: ParsedRequest;
        try {
          req = parseRequestLine(line, fallbackId);
        } catch (err) {
          // Report against the SENDER's own id whenever the line carried a
          // usable one. Answering a rejected request under a generated id
          // leaves the GUI's promise pending forever, which is a hang rather
          // than an error.
          fail(idFromLine(line) ?? fallbackId, err);
          return;
        }

        if (req.kind === 'cancel') {
          const emit = emitter(req.id);
          const live = inflight.get(req.target);
          if (live) {
            live.abort();
            emit('request.result', { cancelled: req.target, state: 'aborting' });
            return;
          }
          const queued = queue.findIndex((q) => q.id === req.target);
          if (queued >= 0) {
            const [dropped] = queue.splice(queued, 1);
            emitter(dropped!.id)('request.error', {
              code: 'E_CANCELLED', message: 'cancelled before it started', retryable: false,
            });
            emit('request.result', { cancelled: req.target, state: 'dequeued' });
            return;
          }
          emit('request.result', { cancelled: req.target, state: 'unknown' });
          return;
        }

        if (queue.length >= MAX_QUEUE_DEPTH) {
          fail(req.id, new LaimaError('E_CONFLICT', 'request queue is full', {
            hint: `At most ${MAX_QUEUE_DEPTH} requests may be queued. Wait for a terminal event before sending more.`,
            retryable: true,
          }));
          return;
        }
        queue.push(req);
        notify();
      }

      async function execute(req: RunRequest): Promise<void> {
        const emit = emitter(req.id);
        const controller = new AbortController();
        // A SIGINT on the transport itself cancels whatever it is running.
        const onParentAbort = (): void => { controller.abort(); };
        ctx.signal.addEventListener('abort', onParentAbort, { once: true });
        inflight.set(req.id, controller);

        let terminal = false;
        try {
          // Acknowledge receipt before anything can fail, so the GUI always
          // sees its request enter the system.
          emit('request.accepted', { argv: req.argv });

          const globals = extractGlobals(req.argv);

          // Global-only requests are answered exactly as `main()` answers them
          // on the command line. The GUI legitimately asks for `["--version"]`,
          // and routing that as a command would report `unknown command ""`.
          if (globals.version) {
            emit('request.result', { version, bun: Bun.version });
            terminal = true;
            return;
          }
          if (globals.rest.length === 0) {
            if (globals.help) {
              emit('request.result', { help: router.helpText() });
              terminal = true;
              return;
            }
            throw new LaimaError('E_INVALID_ARGUMENT', 'the request named no command', {
              hint: 'Send ["--help"] for the command list.',
            });
          }
          if (globals.rest[0] === 'request') {
            throw new LaimaError('E_INVALID_ARGUMENT', 'a request may not start another transport', {
              hint: 'Send the command you want to run, not `request`.',
            });
          }
          const resolved = router.resolve(globals.rest);
          if (!resolved) {
            throw new LaimaError('E_INVALID_ARGUMENT', `unknown command "${globals.rest.join(' ')}"`, {
              hint: 'Send ["--help"] for the command list.',
            });
          }

          if (globals.help) {
            emit('request.result', { help: router.helpText(resolved.command) });
            terminal = true;
            return;
          }

          // Each request gets its own Output so the command writes through the
          // normal contract; this writer only re-frames those lines with the
          // request id and a per-request sequence number.
          const out = new Output('jsonl', (chunk) => {
            for (const raw of chunk.split('\n')) {
              const line = raw.trim();
              if (line.length === 0) continue;
              try {
                const parsed = JSON.parse(line) as LaimaEvent;
                if (parsed.event === 'request.result' || parsed.event === 'request.error') terminal = true;
                emit(parsed.event, parsed.data ?? {}, {
                  ...(parsed.runId ? { runId: parsed.runId } : {}),
                  ...(parsed.stepId ? { stepId: parsed.stepId } : {}),
                  ...(parsed.installId ? { installId: parsed.installId } : {}),
                });
              } catch {
                // A command that writes non-JSON to stdout in jsonl mode is
                // violating C02. Report it rather than corrupt the stream.
                emit('log', { level: 'error', message: 'command emitted a non-JSON line in jsonl mode' });
              }
            }
          }, (chunk) => { ctx.out.diag(chunk.replace(/\n$/, '')); });

          await resolved.command.run({
            argv: resolved.rest,
            out,
            format: 'jsonl',
            // The GUI has no terminal: a missing approval must be an error,
            // never a hidden prompt on a stdin that belongs to the transport.
            nonInteractive: true,
            yes: globals.yes,
            signal: controller.signal,
          });
        } catch (err) {
          // Uses this request's own emit so `seq` stays monotonic after any
          // events the command already produced.
          emit('request.error', toLaimaError(err).toStructured() as unknown as Record<string, unknown>);
          terminal = true;
        } finally {
          inflight.delete(req.id);
          ctx.signal.removeEventListener('abort', onParentAbort);
          // A command that returned without emitting a terminal event would
          // leave the GUI waiting forever.
          if (!terminal) emit('request.result', {});
        }
      }

      const reader = (async () => {
        const splitter = new LineSplitter();
        try {
          for await (const chunk of Bun.stdin.stream()) {
            for (const line of splitter.push(chunk)) handleLine(line);
            if (splitter.dropped > 0) {
              ctx.out.diag(`request: dropped ${splitter.dropped} over-long line(s)`);
            }
          }
          for (const line of splitter.flush()) handleLine(line);
        } finally {
          readerDone = true;
          notify();
        }
      })();

      const worker = (async () => {
        for (;;) {
          const next = queue.shift();
          if (next) { await execute(next); continue; }
          if (readerDone) return;
          await new Promise<void>((resolve) => { wake = resolve; });
        }
      })();

      await Promise.all([reader, worker]);
      // The transport's own terminal state is the exit code; it must not emit
      // a bare envelope, which would be an unaddressed line in the stream.
    },
  };
}
