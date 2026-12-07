import { readdir, stat, rename, rm, copyFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { Artifact, Run, Modality } from '../../contracts/types.ts';
import { LaimaError } from '../../contracts/errors.ts';
import { ensureDir, pathExists, sha256File, writeJsonAtomic, readJson } from '../fsx.ts';
import { detectType } from '../context/detect.ts';
import type { ProjectLayout } from '../paths.ts';

/**
 * Artifact staging and publication (F05, F06).
 *
 * Every run writes to `.laima/runs/<run-id>/staging/`. Nothing is published
 * until the outputs have been validated, so a failed or cancelled run leaves
 * the previous successful output untouched.
 */

export const MANIFEST_NAME = 'artifacts.json';

export interface RunPaths {
  dir: string;
  runJson: string;
  events: string;
  stderr: string;
  staging: string;
}

export function runPaths(layout: ProjectLayout, runId: string): RunPaths {
  const dir = join(layout.runsDir, runId);
  return {
    dir,
    runJson: join(dir, 'run.json'),
    events: join(dir, 'events.jsonl'),
    stderr: join(dir, 'stderr.log'),
    staging: join(dir, 'staging'),
  };
}

export function newRunId(now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return `${stamp}-${crypto.randomUUID().slice(0, 8)}`;
}

const toPosix = (p: string): string => (sep === '/' ? p : p.split(sep).join('/'));

export interface CollectOptions {
  runId: string;
  portId: string;
  role: string;
  parents: string[];
  /** When set, only files matching this modality are accepted. */
  expectModality?: Modality;
}

/** Walks the staging dir and turns every file into a typed, hashed artifact. */
export async function collectStaged(stagingDir: string, opts: CollectOptions): Promise<Artifact[]> {
  const out: Artifact[] = [];
  const walk = async (dir: string): Promise<void> => {
    const entries = (await readdir(dir)).sort();
    for (const name of entries) {
      const abs = join(dir, name);
      const info = await stat(abs);
      if (info.isDirectory()) { await walk(abs); continue; }
      if (!info.isFile()) continue;
      const rel = toPosix(relative(stagingDir, abs));
      const detected = await detectType(abs);
      out.push({
        id: `${opts.runId}:${rel}`,
        runId: opts.runId,
        portId: opts.portId,
        relativePath: rel,
        modality: detected.modality,
        mimeType: detected.mimeType,
        role: opts.role,
        bytes: info.size,
        sha256: await sha256File(abs),
        parents: opts.parents,
      });
    }
  };
  if (await pathExists(stagingDir)) await walk(stagingDir);
  out.sort((a, b) => (a.relativePath < b.relativePath ? -1 : 1));
  return out;
}

export interface ValidationRule {
  /** Artifacts must exist at all. */
  requireNonEmpty?: boolean;
  /** Each artifact must be larger than zero bytes. */
  rejectZeroByte?: boolean;
  /** At least one artifact must carry one of these extensions. */
  expectFormats?: string[];
  expectedCount?: number;
}

/**
 * F06 / "no false success": exit code 0 with no artifacts is a FAILURE.
 */
export function validateArtifacts(artifacts: Artifact[], rule: ValidationRule): void {
  if (rule.requireNonEmpty !== false && artifacts.length === 0) {
    throw new LaimaError('E_OUTPUT_MISSING', 'the engine reported success but produced no output files', {
      hint: 'This is treated as a failure. Check the run log (events.jsonl / stderr.log) for what the engine actually did.',
    });
  }
  if (rule.rejectZeroByte !== false) {
    const empty = artifacts.filter((a) => a.bytes === 0);
    if (empty.length > 0) {
      throw new LaimaError('E_OUTPUT_MISSING', `${empty.length} output file(s) are empty`, {
        hint: `Empty: ${empty.map((a) => a.relativePath).join(', ')}`,
        details: { empty: empty.map((a) => a.relativePath) },
      });
    }
  }
  if (rule.expectedCount !== undefined && artifacts.length !== rule.expectedCount) {
    throw new LaimaError('E_OUTPUT_MISSING', `expected ${rule.expectedCount} output file(s), got ${artifacts.length}`, {
      details: { expected: rule.expectedCount, actual: artifacts.length },
    });
  }
  if (rule.expectFormats && rule.expectFormats.length > 0) {
    const lower = rule.expectFormats.map((f) => (f.startsWith('.') ? f : `.${f}`).toLowerCase());
    const ok = artifacts.some((a) => lower.some((ext) => a.relativePath.toLowerCase().endsWith(ext)));
    if (!ok) {
      throw new LaimaError('E_OUTPUT_MISSING', `no output matches the requested format(s): ${rule.expectFormats.join(', ')}`, {
        details: { produced: artifacts.map((a) => a.relativePath) },
      });
    }
  }
}

export interface PublishOptions {
  stagingDir: string;
  /** Absolute destination directory. */
  destination: string;
  collision: 'new-run' | 'fail' | 'replace-confirmed';
  /** Required when collision === 'replace-confirmed'. */
  confirmed?: boolean;
}

/**
 * Publishes staged files. `new-run` writes into a fresh per-run subdirectory so
 * collisions are structurally impossible. `fail` refuses on any existing file.
 * `replace-confirmed` requires an explicit confirmation flag — there is no
 * default overwrite path anywhere in laima.
 *
 * Multi-file publication is NOT claimed to be globally atomic: it is a
 * per-file move plus a manifest written last, and the manifest is the commit
 * point readers use.
 */
export async function publish(opts: PublishOptions): Promise<string> {
  const dest = opts.destination;
  await ensureDir(dest);

  const staged = await listFilesRecursive(opts.stagingDir);
  if (opts.collision === 'fail') {
    const clashes: string[] = [];
    for (const rel of staged) {
      if (await pathExists(join(dest, rel))) clashes.push(rel);
    }
    if (clashes.length > 0) {
      throw new LaimaError('E_CONFLICT', `${clashes.length} output file(s) already exist in ${dest}`, {
        hint: `Existing: ${clashes.slice(0, 5).join(', ')}. Use collision "new-run" or confirm a replace explicitly.`,
        details: { clashes },
      });
    }
  }
  if (opts.collision === 'replace-confirmed' && !opts.confirmed) {
    throw new LaimaError('E_APPROVAL_REQUIRED', 'collision policy "replace-confirmed" needs explicit confirmation', {
      hint: 'Pass --confirm-replace. laima never overwrites existing outputs by default.',
    });
  }

  for (const rel of staged) {
    const from = join(opts.stagingDir, rel);
    const to = join(dest, rel);
    await ensureDir(join(to, '..'));
    try {
      await rename(from, to);
    } catch (err) {
      // Cross-device rename fails; fall back to copy + remove so publication
      // still works when staging and destination are on different filesystems.
      if ((err as NodeJS.ErrnoException).code === 'EXDEV') {
        await copyFile(from, to);
        await rm(from, { force: true });
      } else {
        throw err;
      }
    }
  }
  return dest;
}

async function listFilesRecursive(root: string): Promise<string[]> {
  if (!(await pathExists(root))) return [];
  const out: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const name of (await readdir(dir)).sort()) {
      const abs = join(dir, name);
      const info = await stat(abs);
      if (info.isDirectory()) await walk(abs);
      else if (info.isFile()) out.push(toPosix(relative(root, abs)));
    }
  };
  await walk(root);
  return out;
}

export async function writeManifest(dir: string, run: Run): Promise<string> {
  const path = join(dir, MANIFEST_NAME);
  await writeJsonAtomic(path, {
    schemaVersion: 1,
    runId: run.id,
    stepId: run.stepId ?? null,
    recipeId: run.recipeId,
    recipeVersion: run.recipeVersion,
    engineVersion: run.engineVersion,
    fingerprint: run.fingerprint,
    finishedAt: run.finishedAt ?? null,
    // Prompts and instructions are NOT written into the manifest: they can
    // carry user content the user did not ask to persist (S03).
    artifacts: run.outputs,
  });
  return path;
}

export async function readManifest(dir: string): Promise<{ runId: string; artifacts: Artifact[] } | null> {
  const path = join(dir, MANIFEST_NAME);
  if (!(await pathExists(path))) return null;
  return readJson(path);
}
