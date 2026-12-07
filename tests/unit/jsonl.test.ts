import { describe, expect, test } from 'bun:test';
import { LineSplitter, JsonlParser, DEFAULT_MAX_LINE_LENGTH } from '../../src/contracts/jsonl.ts';

/**
 * Line framing is shared by the CLI's request reader and the WebView
 * transport. Chunks arrive at arbitrary byte boundaries in both directions, so
 * these are the cases that actually bite in production.
 */

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('LineSplitter', () => {
  test('splits complete lines and holds the partial one back', () => {
    const s = new LineSplitter();
    expect(s.push('a\nb\nc')).toEqual(['a', 'b']);
    expect(s.push('de\n')).toEqual(['cde']);
  });

  test('a multi-byte character split across chunks survives', () => {
    const s = new LineSplitter();
    const raw = bytes('héllo wörld — ok\n');
    // Split mid-character: 'é' is two bytes.
    const cut = 2;
    expect(s.push(raw.slice(0, cut))).toEqual([]);
    expect(s.push(raw.slice(cut))).toEqual(['héllo wörld — ok']);
  });

  test('one byte at a time reassembles exactly', () => {
    const s = new LineSplitter();
    const text = '{"event":"log","data":{"m":"ünïcode ✓"}}\n';
    const raw = bytes(text);
    const out: string[] = [];
    for (const byte of raw) out.push(...s.push(new Uint8Array([byte])));
    expect(out).toEqual([text.trimEnd()]);
  });

  test('flush returns a trailing line with no newline', () => {
    const s = new LineSplitter();
    expect(s.push('tail-without-newline')).toEqual([]);
    expect(s.flush()).toEqual(['tail-without-newline']);
    expect(s.flush()).toEqual([]);
  });

  test('empty lines are dropped, not emitted as empty strings', () => {
    const s = new LineSplitter();
    expect(s.push('a\n\n\nb\n')).toEqual(['a', 'b']);
  });

  test('CRLF keeps the carriage return for the parser to trim', () => {
    const s = new LineSplitter();
    expect(s.push('{"a":1}\r\n')).toEqual(['{"a":1}\r']);
  });

  test('an over-long line is dropped and counted, not buffered forever', () => {
    const s = new LineSplitter(64);
    expect(s.push('x'.repeat(200))).toEqual([]);
    expect(s.dropped).toBe(1);
    // The tail of the dropped line is discarded, and the NEXT line is fine.
    expect(s.push('still-garbage\ngood\n')).toEqual(['good']);
    expect(s.dropped).toBe(1);
  });

  test('the default cap is generous enough for real events', () => {
    const s = new LineSplitter();
    const big = JSON.stringify({ v: 1, seq: 1, event: 'log', data: { m: 'y'.repeat(100_000) } });
    expect(s.push(`${big}\n`)).toEqual([big]);
    expect(s.dropped).toBe(0);
    expect(DEFAULT_MAX_LINE_LENGTH).toBeGreaterThan(100_000);
  });
});

describe('JsonlParser', () => {
  const event = (seq: number): string =>
    JSON.stringify({ v: 1, seq, ts: '2026-12-07T00:00:00.000Z', event: 'log', data: { seq } });

  test('parses events across chunk boundaries', () => {
    const p = new JsonlParser();
    const text = `${event(1)}\n${event(2)}\n`;
    const half = Math.floor(text.length / 3);
    const out = [...p.push(text.slice(0, half)), ...p.push(text.slice(half))];
    expect(out.map((e) => e.seq)).toEqual([1, 2]);
  });

  test('a malformed line is reported, never silently dropped', () => {
    const p = new JsonlParser();
    const out = p.push(`not json\n${event(1)}\n`);
    expect(out.map((e) => e.seq)).toEqual([1]);
    expect(p.malformedCount).toBe(1);
    expect(p.malformed[0]).toBe('not json');
  });

  test('valid JSON that is not an event is malformed too', () => {
    // A bare `{}` has no event name: accepting it would let a broken producer
    // look like an empty success.
    const p = new JsonlParser();
    expect(p.push('{"hello":"world"}\n')).toEqual([]);
    expect(p.malformedCount).toBe(1);
  });

  test('the malformed sample is bounded while the count is not', () => {
    const p = new JsonlParser();
    for (let i = 0; i < 100; i++) p.push('garbage\n');
    expect(p.malformedCount).toBe(100);
    expect(p.malformed.length).toBeLessThanOrEqual(32);
  });

  test('CRLF-terminated events still parse', () => {
    const p = new JsonlParser();
    expect(p.push(`${event(1)}\r\n`).map((e) => e.seq)).toEqual([1]);
    expect(p.malformedCount).toBe(0);
  });

  test('flush parses a final line with no trailing newline', () => {
    const p = new JsonlParser();
    expect(p.push(event(7))).toEqual([]);
    expect(p.flush().map((e) => e.seq)).toEqual([7]);
  });
});
