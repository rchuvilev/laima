import { platform, arch, cpus, totalmem, freemem, release } from 'node:os';
import { runtimeVersion, file, which as whichBin } from '../runtime-compat.ts';
import { statfs } from 'node:fs/promises';
import type { SystemProfile, Engine } from '../../contracts/types.ts';
import { ENGINES } from '../catalog/engines.ts';
import { runProcess } from '../process/spawn.ts';
import { getAdapter } from '../engines/adapter.ts';
// NOTE: the adapter MODULES are deliberately not imported here. Importing
// them created the cycle profile -> ffmpeg -> spawn -> profile, which the
// bundler resolved by emitting contracts/errors.ts twice; `instanceof` then
// failed across the duplicate and every typed error became E_IO in the
// bundle only. Registration belongs to the entry point (see
// src/core/engines/registry.ts), detection only READS the registry.

/**
 * Hardware discovery (M04).
 *
 * Rule enforced throughout: a value that could not be measured is `null` and
 * its name is listed in `unknown`. It is never 0, and never an assumption that
 * something is compatible.
 */

export async function buildSystemProfile(): Promise<SystemProfile> {
  const unknown: string[] = [];
  const cpuList = cpus();

  const cpuModel = cpuList.length > 0 ? (cpuList[0]!.model ?? null) : null;
  if (!cpuModel) unknown.push('cpuModel');

  const cores = cpuList.length > 0 ? cpuList.length : null;
  if (cores === null) unknown.push('cpuCores');

  const total = safeNumber(totalmem());
  if (total === null) unknown.push('totalMemoryBytes');

  const available = await availableMemory();
  if (available === null) unknown.push('availableMemoryBytes');

  const diskFree = await freeDisk(process.cwd());
  if (diskFree === null) unknown.push('diskFreeBytes');

  const gpus = await detectGpus();
  if (gpus.length === 0) unknown.push('gpus');

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    os: platform(),
    arch: arch(),
    cpuModel,
    cpuCores: cores,
    totalMemoryBytes: total,
    availableMemoryBytes: available,
    gpus,
    diskFreeBytes: diskFree,
    // `inference` reports what the ONNX engine will ACTUALLY use here. The
    // gap between wasm/1-thread and webgpu is an order of magnitude on the
    // vision models, so a user comparing timings has to know which one they
    // measured. It is a string because runtimes is Record<string,string>.
    runtimes: {
      bun: runtimeVersion(),
      kernel: release(),
      inference: inferenceCapability(),
    },
    unknown,
  };
}

/** Device and thread count the transformers-js engine resolves to here. */
function inferenceCapability(): string {
  const hasGpu = typeof (globalThis as { navigator?: { gpu?: unknown } }).navigator?.gpu !== 'undefined';
  const browser = typeof (globalThis as { window?: unknown }).window !== 'undefined';
  const override = Number(process.env.LAIMA_THREADS ?? '');
  const threads = Number.isFinite(override) && override >= 1 ? Math.trunc(override) : (browser ? 4 : 1);
  const device = hasGpu ? 'webgpu' : 'wasm';
  const why = hasGpu
    ? 'WebGPU available'
    : browser
      ? 'no WebGPU in this browser'
      : 'CLI runtimes expose no navigator.gpu, and ORT WASM threads need blob: workers Bun/Node cannot load — set LAIMA_THREADS to override';
  return `${device}, ${threads} thread(s) — ${why}`;
}

function safeNumber(v: number): number | null {
  return Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * macOS `os.freemem()` is misleading (it excludes purgeable/compressed memory),
 * so on darwin we read vm_stat. On Linux, MemAvailable is the right field —
 * free memory alone understates what a process can actually get.
 */
async function availableMemory(): Promise<number | null> {
  if (platform() === 'linux') {
    try {
      const meminfo = await file('/proc/meminfo').text();
      const match = /MemAvailable:\s+(\d+)\s+kB/.exec(meminfo);
      if (match) return Number(match[1]) * 1024;
    } catch { /* fall through */ }
  }
  if (platform() === 'darwin') {
    const res = await runProcess({ argv: ['vm_stat'], timeoutMs: 5000 }).catch(() => null);
    if (res && res.code === 0) {
      const pageSize = Number(/page size of (\d+) bytes/.exec(res.stdout)?.[1] ?? 4096);
      const free = Number(/Pages free:\s+(\d+)/.exec(res.stdout)?.[1] ?? 0);
      const inactive = Number(/Pages inactive:\s+(\d+)/.exec(res.stdout)?.[1] ?? 0);
      const speculative = Number(/Pages speculative:\s+(\d+)/.exec(res.stdout)?.[1] ?? 0);
      const pages = free + inactive + speculative;
      if (pages > 0) return pages * pageSize;
    }
    return null;
  }
  return safeNumber(freemem());
}

async function freeDisk(path: string): Promise<number | null> {
  try {
    const fs = await statfs(path);
    const bytes = Number(fs.bavail) * Number(fs.bsize);
    return Number.isFinite(bytes) && bytes >= 0 ? bytes : null;
  } catch {
    return null;
  }
}

async function detectGpus(): Promise<SystemProfile['gpus']> {
  const out: SystemProfile['gpus'] = [];

  // NVIDIA: fixed argv, no shell. Absence of nvidia-smi is not an error.
  const nv = await runProcess({
    argv: ['nvidia-smi', '--query-gpu=name,memory.total', '--format=csv,noheader,nounits'],
    timeoutMs: 8000,
  }).catch(() => null);
  if (nv && nv.code === 0) {
    for (const line of nv.stdout.split('\n')) {
      const [name, mib] = line.split(',').map((s) => s.trim());
      if (!name) continue;
      const vram = Number(mib);
      out.push({ name, vramBytes: Number.isFinite(vram) ? vram * 1024 * 1024 : null, backend: 'cuda' });
    }
  }

  if (platform() === 'darwin' && out.length === 0) {
    const sp = await runProcess({
      argv: ['system_profiler', '-json', 'SPDisplaysDataType'],
      timeoutMs: 15000,
    }).catch(() => null);
    if (sp && sp.code === 0) {
      try {
        const parsed = JSON.parse(sp.stdout) as { SPDisplaysDataType?: { sppci_model?: string }[] };
        for (const d of parsed.SPDisplaysDataType ?? []) {
          if (d.sppci_model) {
            // Apple Silicon has unified memory: VRAM is not separately reported,
            // so it stays unknown rather than being invented from total RAM.
            out.push({ name: d.sppci_model, vramBytes: null, backend: 'metal' });
          }
        }
      } catch { /* unparseable output is not a GPU claim */ }
    }
  }
  return out;
}

export interface EngineDetection {
  engineId: string;
  title: string;
  kind: Engine['kind'];
  available: boolean;
  version: string | null;
  path: string | null;
  reason: string | null;
}

export async function detectEngines(): Promise<EngineDetection[]> {
  const results: EngineDetection[] = [];
  for (const engine of ENGINES) {
    if (engine.kind === 'builtin') {
      results.push({
        engineId: engine.id, title: engine.title, kind: engine.kind,
        available: true, version: '1.0.0', path: null, reason: null,
      });
      continue;
    }
    if (!engine.binary) {
      // 🔴 An engine without a binary is not automatically undetectable: a
      // js-worker runs IN PROCESS and its adapter knows whether it can work.
      // Reporting "no detection probe defined" for a registered, working
      // adapter made `engine list` contradict the adapter's own probe — and
      // `engine list` is exactly what a user reads to decide what runs.
      const adapter = getAdapter(engine.id);
      if (adapter) {
        const probe = await adapter.probe().catch((err: unknown) => ({
          available: false, version: null,
          reason: `probe failed: ${(err as Error).message}`,
        }));
        results.push({
          engineId: engine.id, title: engine.title, kind: engine.kind,
          available: probe.available, version: probe.version, path: null,
          reason: probe.reason,
        });
        continue;
      }
      results.push({
        engineId: engine.id, title: engine.title, kind: engine.kind,
        available: false, version: null, path: null,
        reason: 'no detection probe defined for this engine kind',
      });
      continue;
    }
    const which = whichBin(engine.binary);
    if (!which) {
      results.push({
        engineId: engine.id, title: engine.title, kind: engine.kind,
        available: false, version: null, path: null,
        reason: `binary "${engine.binary}" not found on PATH`,
      });
      continue;
    }
    let version: string | null = null;
    if (engine.versionArgs) {
      const probe = await runProcess({
        argv: [which, ...engine.versionArgs], timeoutMs: 10_000,
      }).catch(() => null);
      if (probe && engine.versionPattern) {
        const m = new RegExp(engine.versionPattern).exec(`${probe.stdout}\n${probe.stderr}`);
        version = m?.[1] ?? null;
      }
    }
    results.push({
      engineId: engine.id, title: engine.title, kind: engine.kind,
      available: true, version, path: which, reason: null,
    });
  }
  return results;
}
