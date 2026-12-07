import type { LaimaEvent } from './types.ts';

/**
 * JSONL line framing, shared by every consumer of the protocol: the CLI's
 * `request` stdin reader, the core run engine, and the WebView transport.
 *
 * It lives in `contracts/` on purpose. The UI may import only serialisable
 * contract code, and both ends of the transport must frame lines identically —
 * two implementations of "where does a line end" is exactly how a stream
 * silently desynchronises.
 */

/**
 * Longest single line accepted, in UTF-16 code units (not bytes — the buffer
 * is decoded text, so counting characters is what is actually cheap here).
 * A producer that exceeds it is misbehaving; the line is dropped and counted
 * rather than allowed to grow the buffer without bound.
 */
export const DEFAULT_MAX_LINE_LENGTH = 1 << 20;

export class LineSplitter {
  private buffer = '';
  private readonly decoder = new TextDecoder('utf-8');
  /** True while discarding the remainder of an over-long line. */
  private discarding = false;
  private droppedLines = 0;

  constructor(private readonly maxLineLength: number = DEFAULT_MAX_LINE_LENGTH) {}

  /** Number of lines discarded for exceeding `maxLineLength`. */
  get dropped(): number { return this.droppedLines; }

  /**
   * Chunks arrive at arbitrary byte boundaries — mid-line AND mid-character —
   * so the decoder stays in streaming mode and partial lines are buffered.
   */
  push(chunk: Uint8Array | string): string[] {
    this.buffer += typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true });
    const lines: string[] = [];

    for (;;) {
      const newline = this.buffer.indexOf('\n');
      if (newline < 0) break;
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      if (this.discarding) {
        // Tail of a line already counted as dropped.
        this.discarding = false;
        continue;
      }
      if (line.length > 0) lines.push(line);
    }

    if (this.buffer.length > this.maxLineLength) {
      // No newline in sight and the buffer is already over the cap: this line
      // can never be delivered, so stop accumulating it.
      this.buffer = '';
      if (!this.discarding) { this.discarding = true; this.droppedLines += 1; }
    }
    return lines;
  }

  /** Call at end-of-stream to flush a final line with no trailing newline. */
  flush(): string[] {
    const tail = this.buffer + this.decoder.decode();
    this.buffer = '';
    if (this.discarding) { this.discarding = false; return []; }
    return tail.length > 0 ? [tail] : [];
  }
}

/** Keeps the malformed sample bounded; a broken producer must not exhaust memory. */
const MAX_MALFORMED_SAMPLES = 32;

/**
 * Incremental parser for the event stream.
 *
 * A malformed line is reported, never silently dropped: a stream that cannot
 * be parsed is a failure, not an empty success.
 */
export class JsonlParser {
  private readonly splitter: LineSplitter;
  /** Up to MAX_MALFORMED_SAMPLES offending lines, for diagnostics. */
  readonly malformed: string[] = [];
  private malformedTotal = 0;

  constructor(maxLineLength: number = DEFAULT_MAX_LINE_LENGTH) {
    this.splitter = new LineSplitter(maxLineLength);
  }

  /** Total malformed lines seen, including those past the sample cap. */
  get malformedCount(): number { return this.malformedTotal; }
  /** Lines discarded by the length cap before they could even be parsed. */
  get droppedCount(): number { return this.splitter.dropped; }

  push(chunk: Uint8Array | string): LaimaEvent[] {
    return this.collect(this.splitter.push(chunk));
  }

  flush(): LaimaEvent[] {
    return this.collect(this.splitter.flush());
  }

  private collect(lines: string[]): LaimaEvent[] {
    const out: LaimaEvent[] = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (line.length === 0) continue;
      const parsed = this.parseLine(line);
      if (parsed) out.push(parsed);
    }
    return out;
  }

  private parseLine(line: string): LaimaEvent | null {
    try {
      const value = JSON.parse(line) as LaimaEvent;
      if (value && typeof value === 'object' && typeof value.event === 'string' && typeof value.seq === 'number') {
        return value;
      }
    } catch {
      // fall through to the malformed path
    }
    this.malformedTotal += 1;
    if (this.malformed.length < MAX_MALFORMED_SAMPLES) this.malformed.push(line);
    return null;
  }
}
