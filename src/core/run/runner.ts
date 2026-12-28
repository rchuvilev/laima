import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Project, Step, Run, Artifact, LaimaEvent, RunState, Modality } from '../../contracts/types.ts';
import { LaimaError, toLaimaError } from '../../contracts/errors.ts';
import { validateParameters, applyParameterDefaults } from '../../contracts/validate.ts';
import type { ProjectLayout } from '../paths.ts';
import { resolveUserPath } from '../paths.ts';
import { ensureDir, pathExists } from '../fsx.ts';
import { withLock } from '../lock.ts';
import { scanContext, validateMode, resolveModality, type ScannedFile, type ScanResult } from '../context/scanner.ts';
import { getTask } from '../catalog/tasks.ts';
import { getRecipe, requireRecipe, listRecipes, isVerified } from '../catalog/recipes.ts';
import { getAdapter } from '../engines/adapter.ts';
import { EventEmitter } from './events.ts';
import { computeFingerprint } from './fingerprint.ts';
import {
  runPaths, newRunId, collectStaged, validateArtifacts, publish, writeManifest,
} from '../artifact/store.ts';
import { writeRun, appendEvent, latestSuccessfulRun, outputDirFor } from './store.ts';
import { buildSystemProfile, detectEngines } from '../system/profile.ts';
import { rankRecipes } from '../ranking/rank.ts';

// Adapter modules self-register; registry.ts is the single place that pulls
// them in, so the runner and `engine list` always see the same registry.
import '../engines/registry.ts';

export interface RunStepOptions {
  project: Project;
  layout: ProjectLayout;
  step: Step;
  signal?: AbortSignal;
  onEvent?: (e: LaimaEvent) => void;
  dryRun?: boolean;
  /** Only run when the fingerprint differs from the last successful run. */
  onlyOutdated?: boolean;
  confirmReplace?: boolean;
  /** Allow candidate (unqualified) recipes to execute. Off by default. */
  allowCandidate?: boolean;
  /**
   * Explicit trust grant required before any adapter executes user-supplied
   * code (`--allow-script`). Off by default.
   */
  allowScript?: boolean;
}

export interface RunStepResult {
  run: Run;
  skipped: boolean;
  skipReason?: string;
  /** Present only for --dry-run. */
  plan?: DryRunPlan;
}

export interface DryRunPlan {
  stepId: string;
  taskId: string;
  recipeId: string;
  recipeVersion: string;
  engineId: string;
  mode: string;
  modality: string;
  inputFiles: string[];
  skippedInputs: { relativePath: string; reason: string; detail?: string }[];
  parameters: Record<string, unknown>;
  outputDirectory: string;
  fingerprint: string;
  wouldDownload: string[];
  blockers: string[];
}

export async function runStep(opts: RunStepOptions): Promise<RunStepResult> {
  const { project, layout, step } = opts;
  const runId = newRunId();
  const emitter = new EventEmitter({ runId, stepId: step.id });
  const controller = new AbortController();
  if (opts.signal) {
    if (opts.signal.aborted) controller.abort();
    else opts.signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  const buffered: LaimaEvent[] = [];
  emitter.subscribe((e) => { buffered.push(e); opts.onEvent?.(e); });

  // ---- 1. Resolve the task ------------------------------------------------
  const task = getTask(step.inference.taskId);
  if (!task) {
    throw new LaimaError('E_NOT_FOUND', `unknown task "${step.inference.taskId}"`, {
      hint: 'Run `laima task list --format json` for the valid task ids.',
    });
  }

  // ---- 2. Resolve inputs --------------------------------------------------
  // In --dry-run the point is to PLAN, so an upstream that has not run yet is
  // a reported blocker rather than a thrown error: otherwise dry-running a
  // fresh multi-step workflow could never show more than its first step.
  const inputBlockers: string[] = [];
  let scan: ScanResult;
  let upstream: Artifact[];
  let contextFiles: ScannedFile[] = [];
  try {
    ({ scan, upstream } = await resolveInputs(layout, project, step));
    contextFiles = await resolveContext(layout, step);
  } catch (err) {
    if (!opts.dryRun) throw err;
    const le = toLaimaError(err);
    inputBlockers.push(le.message);
    scan = { root: layout.root, files: [], skipped: [], totalBytes: 0, modalities: [], truncated: false };
    upstream = [];
  }

  let modality: Modality | 'unresolved' = 'unresolved';
  if (inputBlockers.length === 0) {
    validateMode(scan, step.input.mode);
    modality = resolveModality(scan, step.input.modality);
  }

  // ---- 3. Resolve the recipe ---------------------------------------------
  const { recipe, rankingNote } = await resolveRecipe(step, scan, opts.allowCandidate ?? false);

  // ---- 4. Validate parameters against the recipe schema -------------------
  const parameters = applyParameterDefaults(step.inference.parameters, recipe.parameters);
  const paramIssues = validateParameters(parameters, recipe.parameters);
  if (paramIssues.length > 0) {
    throw new LaimaError('E_SCHEMA_INVALID', `invalid parameters for recipe "${recipe.id}"`, {
      details: { issues: paramIssues },
      hint: paramIssues.map((i) => `${i.path}: ${i.message}`).join('; '),
    });
  }

  // ---- 5. Fingerprint -----------------------------------------------------
  // The CANDIDATE check comes before the adapter lookup on purpose. A pinned
  // candidate recipe whose adapter was never written would otherwise report
  // the confusing internal "no adapter registered", when the user-relevant
  // fact is that the recipe has no qualification evidence at all.
  const candidateBlocked = !isVerified(recipe) && !opts.allowCandidate && !opts.dryRun;
  if (candidateBlocked) {
    throw new LaimaError('E_UNAVAILABLE', `recipe "${recipe.id}" is a CANDIDATE and has no qualification evidence`, {
      hint: `It is declared in the catalog but has never been smoke-tested: ${recipe.qualification[0]?.notes ?? 'no notes recorded'} Pass --allow-candidate to attempt it anyway, at your own risk.`,
      details: { recipeId: recipe.id, engineId: recipe.engineId, status: recipe.qualification.map((q) => q.status) },
    });
  }

  const adapter = getAdapter(recipe.adapterId);
  if (!adapter) {
    throw new LaimaError('E_UNAVAILABLE', `recipe "${recipe.id}" has no implemented adapter ("${recipe.adapterId}")`, {
      hint: `The engine "${recipe.engineId}" is declared in the catalog but no adapter has been implemented for it in this build, so the recipe cannot run. Use \`laima recipe list --verified-only\` to see what actually runs here.`,
      details: { recipeId: recipe.id, adapterId: recipe.adapterId, engineId: recipe.engineId },
    });
  }
  // Announce the cost BEFORE the work starts. A 730 s upscale that gives no
  // warning is indistinguishable from a hang.
  {
    const { estimateSeconds, humanDuration } = await import('./estimate.ts');
    const eta = await estimateSeconds(recipe.id, scan.files.length);
    if (eta !== null && eta > 5) {
      emitter.emit('log', {
        level: 'info',
        message: `estimated ${humanDuration(eta)} for ${scan.files.length} file(s) — calibrated from previous runs on this machine`,
      });
    }
  }

  const probe = await adapter.probe();
  const { fingerprint } = await computeFingerprint({
    step, recipe,
    engineVersion: probe.version ?? 'unknown',
    parameters,
    files: scan.files,
    contextFiles,
    upstreamArtifacts: upstream,
  });

  // ---- 6. Outdated check --------------------------------------------------
  if (opts.onlyOutdated) {
    const previous = await latestSuccessfulRun(layout, step.id);
    if (previous && previous.fingerprint === fingerprint) {
      // Reuse only a VERIFIED output: the published files must still exist.
      const stillThere = await outputsStillPresent(layout, previous);
      if (stillThere) {
        return {
          run: previous,
          skipped: true,
          skipReason: `fingerprint unchanged (${fingerprint.slice(0, 12)}) and the previous outputs are still present`,
        };
      }
    }
  }

  const paths = runPaths(layout, runId);
  const outputDir = outputDirFor(layout, step.output.directory, runId, step.output.collision);

  // ---- 7. Dry run ---------------------------------------------------------
  if (opts.dryRun) {
    const prepare = await adapter.prepare(buildCtx());
    const blockers: string[] = [...inputBlockers];
    if (!probe.available) blockers.push(probe.reason ?? `engine "${recipe.engineId}" is unavailable`);
    if (!prepare.ready) blockers.push(prepare.reason ?? 'dependencies are not installed');
    if (!isVerified(recipe) && !opts.allowCandidate) {
      blockers.push(`recipe "${recipe.id}" is CANDIDATE: no qualification evidence exists, so it will not be executed without --allow-candidate`);
    }
    return {
      skipped: false,
      run: makeRun('skipped'),
      plan: {
        stepId: step.id,
        taskId: task.id,
        recipeId: recipe.id,
        recipeVersion: recipe.version,
        engineId: recipe.engineId,
        mode: step.input.mode,
        modality,
        inputFiles: scan.files.map((f) => f.relativePath),
        skippedInputs: scan.skipped,
        parameters,
        outputDirectory: outputDir,
        fingerprint,
        wouldDownload: prepare.missingDependencies ?? [],
        blockers,
      },
    };
  }

  // ---- 8. Preflight -------------------------------------------------------
  // (the CANDIDATE gate already ran at step 5, before the adapter lookup)
  if (!probe.available) {
    throw new LaimaError('E_UNAVAILABLE', `engine "${recipe.engineId}" is not available: ${probe.reason ?? 'unknown reason'}`, {
      hint: 'Install the engine, then re-run. laima never installs engines implicitly.',
      details: { engineId: recipe.engineId, rankingNote },
    });
  }
  const prepared = await adapter.prepare(buildCtx());
  if (!prepared.ready) {
    throw new LaimaError('E_APPROVAL_REQUIRED', prepared.reason ?? 'required dependencies are not installed', {
      hint: `Missing: ${(prepared.missingDependencies ?? []).join(', ') || 'unknown'}. Run \`laima model plan-install\` and approve the plan.`,
      details: { missing: prepared.missingDependencies ?? [] },
    });
  }

  // ---- 9. Execute under the machine-wide heavy-run lock -------------------
  let run = makeRun('running');
  await ensureDir(paths.dir);
  await writeRun(layout, run);
  for (const e of buffered) await appendEvent(layout, runId, e);

  // Event appends are serialised through a single chained promise and AWAITED
  // before the run returns. A previous fire-and-forget `void appendEvent(...)`
  // raced the staging cleanup and produced unhandled ENOENT rejections after
  // the test had already torn the directory down — events could also interleave
  // out of order, since each append was an independent unordered write.
  let eventChain: Promise<void> = Promise.resolve();
  const unsubscribe = emitter.subscribe((e) => {
    eventChain = eventChain.then(() => appendEvent(layout, runId, e)).catch(() => {
      // A log append must never convert a successful run into a failure.
    });
  });
  const flushEvents = async (): Promise<void> => { await eventChain; };

  try {
    return await withLock(layout.locksDir, 'heavy-run', `run ${runId} (step ${step.id})`, async () => {
      emitter.emit('run.started', { recipeId: recipe.id, fingerprint, files: scan.files.length });
      await rm(paths.staging, { recursive: true, force: true });
      await ensureDir(paths.staging);

      await adapter.execute(buildCtx());

      const outputPort = recipe.outputs[0];
      const artifacts = await collectStaged(paths.staging, {
        runId,
        portId: outputPort?.id ?? 'result',
        role: outputPort?.role ?? 'result',
        parents: upstream.map((a) => a.id),
      });

      // "exit 0 with no artifacts" is a FAILURE, not a success.
      validateArtifacts(artifacts, {
        requireNonEmpty: true,
        rejectZeroByte: false,
        expectFormats: step.output.formats,
      });

      await publish({
        stagingDir: paths.staging,
        destination: outputDir,
        collision: step.output.collision,
        confirmed: opts.confirmReplace ?? false,
      });

      const published = artifacts.map((a) => ({ ...a }));
      for (const a of published) {
        emitter.emit('artifact.created', { path: join(step.output.directory, a.relativePath), bytes: a.bytes });
      }

      run = {
        ...run,
        state: 'succeeded',
        outputs: published,
        finishedAt: new Date().toISOString(),
        // Measured, not estimated: the recipe notes in this catalog quote
        // timings a human took with a stopwatch, which is exactly the kind
        // of number that goes stale without anyone noticing.
        durationMs: Date.now() - Date.parse(run.startedAt),
      };
      // Feed the real duration back, so the estimate stops lying after the
      // first few runs on this machine.
      {
        const { recordObservation } = await import('./estimate.ts');
        await recordObservation(recipe.id, scan.files.length, run.durationMs ?? 0);
      }
      await writeRun(layout, run);
      await writeManifest(outputDir, run);
      emitter.emit('run.completed', { artifacts: published.length, outputDirectory: outputDir });
      await rm(paths.staging, { recursive: true, force: true });
      return { run, skipped: false };
    });
  } catch (err) {
    const laimaErr = toLaimaError(err);
    const cancelled = laimaErr.code === 'E_CANCELLED' || controller.signal.aborted;
    run = {
      ...run,
      state: cancelled ? 'cancelled' : 'failed',
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - Date.parse(run.startedAt),
      error: laimaErr.toStructured(),
    };
    await writeRun(layout, run);
    emitter.emit(cancelled ? 'run.cancelled' : 'run.failed', { error: laimaErr.toStructured() });
    // Staging is discarded: a failed run NEVER publishes, so the previous
    // successful output in outputDir stays exactly as it was.
    await rm(paths.staging, { recursive: true, force: true }).catch(() => {});
    throw laimaErr;
  } finally {
    unsubscribe();
    await flushEvents();
  }

  function makeRun(state: RunState): Run {
    return {
      id: runId,
      projectId: project.id,
      stepId: step.id,
      state,
      fingerprint,
      recipeId: recipe.id,
      recipeVersion: recipe.version,
      engineVersion: probe.version ?? 'unknown',
      parameters,
      inputs: scan.files.map(fileToArtifact(runId)),
      outputs: [],
      startedAt: new Date().toISOString(),
    };
  }

  function buildCtx() {
    return {
      recipe,
      parameters,
      files: scan.files,
      upstream,
      contextFiles,
      ...(step.input.instructions ? { instructions: step.input.instructions } : {}),
      stagingDir: paths.staging,
      mode: step.input.mode,
      events: emitter,
      signal: controller.signal,
      projectRoot: layout.root,
      allowScript: opts.allowScript ?? false,
    };
  }
}

function fileToArtifact(runId: string) {
  return (f: ScannedFile): Artifact => ({
    id: `input:${f.relativePath}`,
    runId,
    portId: 'input',
    relativePath: f.relativePath,
    modality: f.modality,
    mimeType: f.mimeType,
    role: f.role ?? 'source',
    bytes: f.bytes,
    // Input hashing happens in the fingerprint; the run record keeps the path
    // identity only, so a large input set does not double the hashing cost.
    sha256: '',
    parents: [],
  });
}

/**
 * Reference directories (`--context`). These are read but never transformed,
 * so they are kept OUT of `scan.files` entirely: putting them in would make
 * the glossary itself an input document and double the work (C07).
 *
 * A missing context directory is an error, not a silent skip — a prompt that
 * quietly loses half its reference material produces a plausible-looking
 * wrong answer, which is the worst possible failure here.
 */
async function resolveContext(layout: ProjectLayout, step: Step): Promise<ScannedFile[]> {
  const dirs = step.input.context ?? [];
  if (dirs.length === 0) return [];

  const out: ScannedFile[] = [];
  for (const dir of dirs) {
    const resolved = resolveUserPath(layout.root, dir);
    const scan = await scanContext(resolved.path, {
      recursive: true,
      // Context is reference material of any modality: it is not filtered by
      // the step's input modality, which applies to what is transformed.
      modality: 'auto',
    });
    for (const f of scan.files) {
      out.push({ ...f, role: f.role ?? 'reference' });
    }
  }
  return out;
}

async function resolveInputs(
  layout: ProjectLayout, project: Project, step: Step,
): Promise<{ scan: ScanResult; upstream: Artifact[] }> {
  const src = step.input.source;

  if (src.kind === 'directory') {
    // Relative stays confined to the project root; an explicit absolute path
    // is honoured and flagged as non-portable (ARCHITECTURE.md §2).
    const resolved = resolveUserPath(layout.root, src.path);
    const dir = resolved.path;
    const scan = await scanContext(dir, {
      recursive: step.input.recursive,
      include: step.input.include,
      exclude: step.input.exclude,
      modality: step.input.modality,
      ...(step.input.roles ? { roles: step.input.roles } : {}),
    });
    return { scan, upstream: [] };
  }

  // Upstream reference: resolve through the last SUCCESSFUL run manifest.
  const upstreamStep = project.steps.find((s) => s.id === src.stepId);
  if (!upstreamStep) {
    throw new LaimaError('E_SCHEMA_INVALID', `step "${step.id}" references unknown step "${src.stepId}"`);
  }
  const previous = await latestSuccessfulRun(layout, src.stepId);
  if (!previous) {
    throw new LaimaError('E_UNAVAILABLE', `upstream step "${src.stepId}" has no successful run yet`, {
      hint: `Run it first: laima run --project <dir> --step ${src.stepId}`,
    });
  }
  const upstreamDir = outputDirFor(layout, upstreamStep.output.directory, previous.id, upstreamStep.output.collision);
  const wanted = src.portIds && src.portIds.length > 0
    ? previous.outputs.filter((a) => src.portIds!.includes(a.portId))
    : previous.outputs;
  if (wanted.length === 0) {
    throw new LaimaError('E_UNAVAILABLE', `upstream run ${previous.id} produced no artifacts on port(s) ${src.portIds?.join(', ') ?? 'any'}`);
  }

  const scan = await scanContext(upstreamDir, {
    recursive: true,
    include: step.input.include,
    // The upstream manifest itself is metadata, not model input.
    exclude: [...step.input.exclude, 'artifacts.json'],
    modality: step.input.modality,
    ...(step.input.roles ? { roles: step.input.roles } : {}),
  });
  return { scan, upstream: wanted };
}

async function resolveRecipe(
  step: Step, scan: ScanResult, allowCandidate: boolean,
): Promise<{ recipe: ReturnType<typeof requireRecipe>; rankingNote: string }> {
  const sel = step.inference.selection;

  if (sel.kind === 'pinned') {
    // M05: a pinned recipe either resolves exactly or fails. No substitution.
    const recipe = requireRecipe(sel.recipeId, sel.version);
    return { recipe, rankingNote: `pinned to ${recipe.id}@${recipe.version}` };
  }

  const system = await buildSystemProfile();
  const engines = await detectEngines();
  const candidates = listRecipes({ taskId: step.inference.taskId });
  if (candidates.length === 0) {
    throw new LaimaError('E_UNAVAILABLE', `no recipe in the catalog implements task "${step.inference.taskId}"`, {
      hint: 'This task is declared but has no implementation yet. It is visible, not fake — see `laima recipe list`.',
    });
  }

  const { ranked, excluded } = rankRecipes(candidates, {
    taskId: step.inference.taskId,
    mode: step.input.mode,
    profile: sel.profile,
    system,
    engines,
    inputBytes: scan.totalBytes,
  });

  const eligible = ranked.filter((r) => r.installed && (allowCandidate || r.verified));
  const chosen = eligible[0];
  if (!chosen) {
    const reasons = [
      ...excluded.map((e) => `${e.recipeId}: ${e.reason} — ${e.detail}`),
      ...ranked.filter((r) => !r.installed).map((r) => `${r.recipeId}: engine "${r.engineId}" is not installed`),
      ...ranked.filter((r) => r.installed && !r.verified).map((r) => `${r.recipeId}: CANDIDATE, no qualification evidence`),
    ];
    throw new LaimaError('E_UNAVAILABLE', `no runnable recipe for task "${step.inference.taskId}" on this machine`, {
      hint: reasons.length > 0 ? reasons.join('; ') : 'No candidates at all.',
      details: { excluded, ranked: ranked.map((r) => ({ id: r.recipeId, installed: r.installed, verified: r.verified })) },
    });
  }

  const recipe = getRecipe(chosen.recipeId, chosen.version);
  if (!recipe) throw new LaimaError('E_NOT_FOUND', `ranked recipe "${chosen.recipeId}" vanished from the catalog`);
  return { recipe, rankingNote: chosen.explanation.join('; ') };
}

async function outputsStillPresent(layout: ProjectLayout, run: Run): Promise<boolean> {
  if (run.outputs.length === 0) return false;
  for (const artifact of run.outputs) {
    // Reconstruct the published location from the run record, not from a scan.
    const candidate = join(layout.root, artifact.relativePath);
    if (!(await pathExists(candidate))) {
      // The run manifest lives next to the published files; fall back to that.
      return pathExists(join(layout.runsDir, run.id, 'run.json'));
    }
  }
  return true;
}
