/**
 * `engine list` must report what an engine's ADAPTER says, not only whether a
 * native binary sits on PATH.
 *
 * 🔴 Measured defect: transformers-js shipped a working adapter whose own
 * probe() returns available:true, and `engine list` still printed
 *     transformers-js  js-worker  no  -  no detection probe defined for this engine kind
 * because detectEngines() only understood `builtin` and `engine.binary`.
 * The integration tests for the adapter all passed while the command users
 * actually run to decide what works reported it missing — a green suite
 * proving nothing about the user-facing answer.
 */
import { test, expect, describe } from 'bun:test';
import '../../src/core/engines/transformers-adapter.ts';
import { detectEngines } from '../../src/core/system/profile.ts';
import { getAdapter } from '../../src/core/engines/adapter.ts';
import { runtimePresent } from '../../src/core/engines/transformers.ts';

describe('engine detection consults adapters', () => {
  test('a js-worker engine with a registered adapter is not reported as "no probe"', async () => {
    const found = (await detectEngines()).find((e) => e.engineId === 'transformers-js');
    expect(found).toBeDefined();
    expect(found!.reason ?? '').not.toContain('no detection probe defined');
  });

  test('detection AGREES with the adapter probe', async () => {
    // The two must never disagree: one of them is what the user reads and the
    // other is what actually runs.
    const adapter = getAdapter('transformers-js')!;
    const probe = await adapter.probe();
    const found = (await detectEngines()).find((e) => e.engineId === 'transformers-js')!;
    expect(found.available).toBe(probe.available);
  });

  test('when the runtime is provisioned, the engine reports available', async () => {
    if (!runtimePresent()) return; // nothing to assert on an unprovisioned box
    const found = (await detectEngines()).find((e) => e.engineId === 'transformers-js')!;
    expect(found.available).toBe(true);
  });

  test('native engines still report the missing binary by name', async () => {
    // Positive control for the change: adding adapter support must not stop
    // native detection from naming what is absent.
    const engines = await detectEngines();
    const native = engines.find((e) => e.engineId === 'whisper-cpp')!;
    expect(native.available).toBe(false);
    expect(native.reason).toContain('whisper-cli');
  });

  test('builtin engines remain available without any probe', async () => {
    const engines = await detectEngines();
    expect(engines.find((e) => e.engineId === 'builtin')!.available).toBe(true);
  });
});
