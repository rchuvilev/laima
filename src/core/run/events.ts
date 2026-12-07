import type { LaimaEvent, EventName } from '../../contracts/types.ts';
import { TERMINAL_EVENTS } from '../../contracts/types.ts';

// Line framing lives in contracts/ so the WebView transport and this engine
// frame the stream identically. Re-exported here for existing importers.
export { JsonlParser, LineSplitter } from '../../contracts/jsonl.ts';

/**
 * Event emitter for the JSONL protocol (ARCHITECTURE.md §4).
 *
 * Guarantees asserted by tests/contract/events.test.ts:
 *  - `seq` is strictly monotonic per emitter, starting at 1.
 *  - exactly one terminal event; later terminal events are refused.
 *  - timestamps are UTC ISO-8601.
 *  - progress with an unknown total stays indeterminate — never a fabricated
 *    percentage (R01).
 */
export class EventEmitter {
  private seq = 0;
  private terminalSent = false;
  private readonly sinks: ((e: LaimaEvent) => void)[] = [];

  constructor(private readonly base: { requestId?: string; runId?: string; stepId?: string } = {}) {}

  subscribe(sink: (e: LaimaEvent) => void): () => void {
    this.sinks.push(sink);
    return () => {
      const i = this.sinks.indexOf(sink);
      if (i >= 0) this.sinks.splice(i, 1);
    };
  }

  get terminated(): boolean { return this.terminalSent; }
  get sequence(): number { return this.seq; }

  emit(event: EventName, data: Record<string, unknown> = {}, overrides: Partial<LaimaEvent> = {}): LaimaEvent | null {
    if (this.terminalSent) return null;
    const isTerminal = TERMINAL_EVENTS.includes(event);
    this.seq += 1;
    const e: LaimaEvent = {
      v: 1,
      ...(this.base.requestId ? { requestId: this.base.requestId } : {}),
      ...(this.base.runId ? { runId: this.base.runId } : {}),
      ...(this.base.stepId ? { stepId: this.base.stepId } : {}),
      ...overrides,
      seq: this.seq,
      ts: new Date().toISOString(),
      event,
      data,
    };
    if (isTerminal) this.terminalSent = true;
    for (const sink of this.sinks) sink(e);
    return e;
  }

  /** `total === null` means unknown: emits an indeterminate progress event. */
  progress(unit: string, done: number, total: number | null): void {
    this.emit('inference.progress', total === null
      ? { unit, done, total: null, indeterminate: true }
      : { unit, done, total, indeterminate: false });
  }

  child(overrides: { runId?: string; stepId?: string }): EventEmitter {
    const child = new EventEmitter({ ...this.base, ...overrides });
    child.subscribe((e) => { for (const sink of this.sinks) sink(e); });
    return child;
  }
}

