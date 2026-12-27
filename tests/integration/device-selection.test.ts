/**
 * Device and thread selection.
 *
 * laima's numbers were all measured on a phone: WASM, one thread. The target
 * is desktop and Apple Silicon, where a browser has WebGPU and threads work.
 * Hardcoding the phone's limits for everyone was leaving an order of
 * magnitude on the table — but requesting WebGPU where it does not exist
 * fails at pipeline construction rather than falling back, so the choice has
 * to be made from what the runtime actually exposes.
 */
import { test, expect, describe } from 'bun:test';
import { join } from 'node:path';
import { resolveDevice, resolveThreads, isBrowser } from '../../src/core/engines/transformers.ts';

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T): T {
  const saved: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try { return fn(); } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

describe('device resolution', () => {
  test('a CLI runtime resolves to wasm, because navigator.gpu is absent', () => {
    // MEASURED: undefined under both Bun 1.4 and Node 22.
    expect(withEnv({ LAIMA_DEVICE: undefined }, resolveDevice)).toBe('wasm');
  });

  test('LAIMA_DEVICE=wasm is honoured even where a GPU exists', () => {
    expect(withEnv({ LAIMA_DEVICE: 'wasm' }, resolveDevice)).toBe('wasm');
  });

  test('LAIMA_DEVICE=webgpu REFUSES rather than silently using wasm', () => {
    // A silent downgrade would make a user believe they measured GPU timings.
    expect(() => withEnv({ LAIMA_DEVICE: 'webgpu' }, resolveDevice)).toThrow(/navigator\.gpu/);
  });

  test('isBrowser is false in a CLI runtime', () => {
    expect(isBrowser()).toBe(false);
  });
});

describe('thread resolution', () => {
  test('defaults to 1 under Bun/Node, where multi-thread ORT crashes', () => {
    // MEASURED: numThreads=4 dies inside worker_threads because ORT builds
    // its worker from a blob: URL that neither runtime loads.
    expect(withEnv({ LAIMA_THREADS: undefined }, resolveThreads)).toBe(1);
  });

  test('LAIMA_THREADS overrides the default, since the user knows their box', () => {
    expect(withEnv({ LAIMA_THREADS: '6' }, resolveThreads)).toBe(6);
  });

  test('a junk LAIMA_THREADS falls back instead of producing NaN threads', () => {
    expect(withEnv({ LAIMA_THREADS: 'lots' }, resolveThreads)).toBe(1);
    expect(withEnv({ LAIMA_THREADS: '0' }, resolveThreads)).toBe(1);
  });
});

describe('system info reports the real ceiling', () => {
  test('inference capability is stated, not left for the user to guess', async () => {
    const p = Bun.spawn(['bun', 'run', join(import.meta.dir, '../../src/cli/index.ts'),
      'system', 'info', '--format', 'json'], { stdout: 'pipe', stderr: 'pipe' });
    const out = await new Response(p.stdout).text();
    await p.exited;
    const data = (JSON.parse(out) as { data: { runtimes: Record<string, string> } }).data;
    expect(data.runtimes.inference).toBeTruthy();
    // It must name the device AND say why, so a slow run is explainable.
    expect(data.runtimes.inference).toMatch(/wasm|webgpu/);
    expect(data.runtimes.inference).toMatch(/thread/);
  }, 120_000);
});
