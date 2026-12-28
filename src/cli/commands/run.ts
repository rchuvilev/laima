import { join, resolve } from 'node:path';
import type { CommandDef } from '../router.ts';
import { parseArgs, requireStr, str, bool, list } from '../args.ts';
import { table } from '../output.ts';
import { LaimaError } from '../../contracts/errors.ts';
import { resolveProjectRoot, projectLayout } from '../../core/paths.ts';
import { loadProject } from '../../core/project/store.ts';
import { runWorkflow, reportStaleness } from '../../core/run/workflow.ts';
import { listRuns, readRun, recoverInterruptedRuns } from '../../core/run/store.ts';
import { scanContext } from '../../core/context/scanner.ts';
import { buildSystemProfile, detectEngines } from '../../core/system/profile.ts';
import { fmtBytes } from '../../core/ranking/rank.ts';
import { listRecipes, isVerified } from '../../core/catalog/recipes.ts';
import { normaliseModality, resolveModalityTask, agentRecipeFor, agentModalities } from '../../core/catalog/modality.ts';
import { getTask } from '../../core/catalog/tasks.ts';
import { stat } from 'node:fs/promises';
import { file } from '../../core/runtime-compat.ts';
import type { Modality } from '../../contracts/types.ts';

const PROJECT_FLAG = {
  project: { type: 'string', describe: 'Project directory or path to project.json', required: true, alias: 'p', placeholder: 'dir' },
} as const;

export const runCommand: CommandDef = {
  name: 'run',
  summary: 'Execute the workflow, a single step, a range, or only outdated steps',
  flags: {
    ...PROJECT_FLAG,
    step: { type: 'string', describe: 'Run exactly this step', placeholder: 'stepId' },
    from: { type: 'string', describe: 'Start at this step', placeholder: 'stepId' },
    to: { type: 'string', describe: 'Stop after this step', placeholder: 'stepId' },
    outdated: { type: 'boolean', describe: 'Skip steps whose fingerprint is unchanged and whose outputs still exist', default: false },
    'dry-run': { type: 'boolean', describe: 'Resolve the plan and report blockers without writing or downloading anything', default: false },
    'continue-on-error': { type: 'boolean', describe: 'Keep going after a failure instead of failing fast', default: false },
    'allow-candidate': { type: 'boolean', describe: 'Permit recipes that have no qualification evidence (at your own risk)', default: false },
    'allow-script': { type: 'boolean', describe: 'Permit script steps to execute code from this project (review it first)', default: false },
    'confirm-replace': { type: 'boolean', describe: 'Explicitly confirm overwriting outputs when collision is replace-confirmed', default: false },
  },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const { project, layout } = await loadProject(resolveProjectRoot(requireStr(args, 'project')));

    // W04: an interrupted run from a previous process is reconciled before we
    // decide what is outdated, so a crashed run is never read as a success.
    const recovered = await recoverInterruptedRuns(layout);
    for (const r of recovered) ctx.out.diag(`recovered interrupted run ${r.id} -> failed`);

    const result = await runWorkflow({
      project, layout,
      ...(str(args, 'step') ? { stepId: str(args, 'step')! } : {}),
      ...(str(args, 'from') ? { from: str(args, 'from')! } : {}),
      ...(str(args, 'to') ? { to: str(args, 'to')! } : {}),
      onlyOutdated: bool(args, 'outdated'),
      dryRun: bool(args, 'dry-run'),
      continueOnError: bool(args, 'continue-on-error'),
      allowCandidate: bool(args, 'allow-candidate'),
      allowScript: bool(args, 'allow-script'),
      confirmReplace: bool(args, 'confirm-replace'),
      signal: ctx.signal,
      onEvent: (e) => ctx.out.event(e),
    });

    if (result.failed > 0) {
      const first = result.outcomes.find((o) => o.state === 'failed')!;
      throw new LaimaError(
        (first.error?.code ?? 'E_EXECUTION_FAILED') as 'E_EXECUTION_FAILED',
        `step "${first.stepId}" failed: ${first.error?.message ?? 'unknown error'}`,
        {
          ...(first.error?.hint ? { hint: first.error.hint } : {}),
          details: { outcomes: result.outcomes as unknown as Record<string, unknown>[] },
        },
      );
    }

    ctx.out.result('run', result, {
      text: () => [
        table(result.outcomes.map((o) => ({
          step: o.stepId, state: o.state, run: o.runId ?? '-',
          note: o.skipReason ?? o.error?.message ?? '',
        })), ['step', 'state', 'run', 'note']),
        '',
        `${result.succeeded} succeeded, ${result.failed} failed, ${result.skipped} skipped`,
        ...(bool(args, 'dry-run')
          ? result.outcomes.flatMap((o) => o.plan
            ? [
              '',
              `plan ${o.stepId}: recipe ${o.plan.recipeId}@${o.plan.recipeVersion} (${o.plan.engineId}), ${o.plan.inputFiles.length} input file(s)`,
              `  fingerprint ${o.plan.fingerprint.slice(0, 16)}  ->  ${o.plan.outputDirectory}`,
              ...o.plan.blockers.map((b) => `  BLOCKER: ${b}`),
            ]
            : [])
          : []),
      ].join('\n'),
    });
  },
};

export const runStatus: CommandDef = {
  name: 'run status',
  summary: 'Show per-step freshness: never-run, up-to-date or stale (with the reason)',
  flags: { ...PROJECT_FLAG },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const { project, layout } = await loadProject(resolveProjectRoot(requireStr(args, 'project')));
    const reports = await reportStaleness(project, layout);
    ctx.out.result('run status', { steps: reports }, {
      text: () => table(reports.map((r) => ({
        step: r.stepId, state: r.state, run: r.lastRunId ?? '-', reason: r.reason,
      })), ['step', 'state', 'run', 'reason']),
    });
  },
};

export const runHistory: CommandDef = {
  name: 'run history',
  summary: 'List recorded runs, newest first',
  flags: {
    ...PROJECT_FLAG,
    step: { type: 'string', describe: 'Only runs of this step', placeholder: 'stepId' },
    limit: { type: 'number', describe: 'Maximum rows', default: 20, placeholder: 'n' },
  },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const layout = projectLayout(resolveProjectRoot(requireStr(args, 'project')));
    const stepFilter = str(args, 'step');
    const limit = (args.flags.limit as number) ?? 20;
    const runs = (await listRuns(layout))
      .filter((r) => !stepFilter || r.stepId === stepFilter)
      .slice(0, limit);
    ctx.out.result('run history', { runs }, {
      text: () => table(runs.map((r) => ({
        run: r.id, step: r.stepId ?? '-', state: r.state,
        recipe: `${r.recipeId}@${r.recipeVersion}`,
        outputs: String(r.outputs.length),
        // '-' when a run never finished. Showing 0 ms for an interrupted run
        // would read as instant success.
        took: r.durationMs === undefined ? '-' : fmtDuration(r.durationMs),
        error: r.error?.code ?? '',
      })), ['run', 'step', 'state', 'recipe', 'outputs', 'took', 'error']),
    });
  },
};

export const artifactList: CommandDef = {
  name: 'artifact list',
  summary: 'List the artifacts a run produced, with hashes',
  flags: {
    ...PROJECT_FLAG,
    run: { type: 'string', describe: 'Run id', required: true, placeholder: 'runId' },
  },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const layout = projectLayout(resolveProjectRoot(requireStr(args, 'project')));
    const run = await readRun(layout, requireStr(args, 'run'));
    if (!run) throw new LaimaError('E_NOT_FOUND', `no run "${requireStr(args, 'run')}"`);
    ctx.out.result('artifact list', { runId: run.id, artifacts: run.outputs }, {
      text: () => table(run.outputs.map((a) => ({
        path: a.relativePath, modality: a.modality, mime: a.mimeType,
        bytes: String(a.bytes), sha256: a.sha256.slice(0, 16),
      })), ['path', 'modality', 'mime', 'bytes', 'sha256']),
    });
  },
};

export const contextScan: CommandDef = {
  name: 'context scan',
  summary: 'Inventory an input folder: what is selected, what is skipped and exactly why',
  flags: {
    input: { type: 'string', describe: 'Directory to scan', required: true, alias: 'i', placeholder: 'dir' },
    recursive: { type: 'boolean', describe: 'Recurse into subdirectories', default: false },
    include: { type: 'string[]', describe: 'Include glob(s)', placeholder: 'glob' },
    exclude: { type: 'string[]', describe: 'Exclude glob(s)', placeholder: 'glob' },
    modality: { type: 'string', describe: 'Keep only this modality', placeholder: 'modality' },
  },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const result = await scanContext(requireStr(args, 'input'), {
      recursive: bool(args, 'recursive'),
      include: list(args, 'include'),
      exclude: list(args, 'exclude'),
      ...(str(args, 'modality') ? { modality: str(args, 'modality') as Modality } : {}),
    });
    ctx.out.result('context scan', result, {
      text: () => [
        table(result.files.map((f) => ({
          path: f.relativePath, modality: f.modality, mime: f.mimeType,
          bytes: String(f.bytes), detected: f.detection + (f.typeMismatch ? ' MISMATCH' : ''),
        })), ['path', 'modality', 'mime', 'bytes', 'detected']),
        '',
        `${result.files.length} file(s), ${fmtBytes(result.totalBytes)}, modalities: ${result.modalities.join(', ') || '(none)'}`,
        ...(result.skipped.length > 0
          ? ['', 'Skipped:', ...result.skipped.map((s) => `  ${s.relativePath}: ${s.reason}${s.detail ? ` — ${s.detail}` : ''}`)]
          : []),
      ].join('\n'),
    });
  },
};

export const systemInfo: CommandDef = {
  name: 'system info',
  summary: 'Hardware and runtime profile. Anything unmeasurable is reported as unknown, never as zero.',
  flags: {},
  async run(ctx) {
    const profile = await buildSystemProfile();
    ctx.out.result('system info', profile, {
      text: () => [
        `os/arch:   ${profile.os} ${profile.arch}`,
        `cpu:       ${profile.cpuModel ?? 'unknown'} (${profile.cpuCores ?? 'unknown'} cores)`,
        `memory:    ${profile.totalMemoryBytes === null ? 'unknown' : fmtBytes(profile.totalMemoryBytes)} total, ${profile.availableMemoryBytes === null ? 'unknown' : fmtBytes(profile.availableMemoryBytes)} available`,
        `disk free: ${profile.diskFreeBytes === null ? 'unknown' : fmtBytes(profile.diskFreeBytes)}`,
        `gpus:      ${profile.gpus.length === 0 ? 'none detected' : profile.gpus.map((g) => `${g.name} (${g.backend}, vram ${g.vramBytes === null ? 'unknown' : fmtBytes(g.vramBytes)})`).join('; ')}`,
        `runtimes:  ${Object.entries(profile.runtimes).map(([k, v]) => `${k}=${v ?? 'unknown'}`).join(', ')}`,
        profile.unknown.length > 0 ? `unknown:   ${profile.unknown.join(', ')}` : 'unknown:   (none)',
      ].join('\n'),
    });
  },
};

export const doctor: CommandDef = {
  name: 'doctor',
  summary: 'Diagnose what works on this machine and what does not, with reasons',
  flags: {},
  async run(ctx) {
    const profile = await buildSystemProfile();
    const engines = await detectEngines();
    const recipes = listRecipes();
    const verified = recipes.filter(isVerified);
    const runnable = verified.filter((r) => engines.find((e) => e.engineId === r.engineId)?.available);

    // 🔴 A finding carries EVIDENCE and a FIX, after ml-studio's diagnostic
    // rule that each one must name "a number the user can check themselves".
    // The previous version emitted 71 WARN lines, 2 OK and ZERO actions —
    // measured — so the two things actually fixable here were buried among
    // sixty notes about engines nobody asked for.
    const findings: {
      level: 'ok' | 'warn' | 'blocked'; message: string; fix?: string;
    }[] = [];

    findings.push({
      level: 'ok',
      message: `${recipes.length} recipe(s) in the catalog; ${verified.length} carry qualification evidence`,
    });
    findings.push({
      level: runnable.length > 0 ? 'ok' : 'blocked',
      message: `${runnable.length} recipe(s) are runnable right now on this machine`,
      ...(runnable.length === 0 ? { fix: 'sh scripts/provision-transformers.sh' } : {}),
    });

    // What the engine will actually use, since it decides every timing.
    findings.push({
      level: 'ok',
      message: `inference device: ${profile.runtimes.inference ?? 'unknown'}`,
    });

    // --- things the user can fix, named individually -----------------------
    const { runtimePresent, weightsPresent } = await import('../../core/engines/transformers.ts');
    if (!runtimePresent()) {
      findings.push({
        level: 'blocked',
        message: 'the transformers.js runtime is not provisioned, so every model recipe is unavailable',
        fix: 'sh scripts/provision-transformers.sh',
      });
    } else {
      const wanted = [...new Set(recipes
        .filter((r) => r.engineId === 'transformers-js' && r.modelVariantId)
        .map((r) => r.modelVariantId!))];
      const missing = wanted.filter((m) => !weightsPresent(m));
      if (missing.length > 0) {
        findings.push({
          level: 'warn',
          message: `${wanted.length - missing.length} of ${wanted.length} model(s) installed; missing: ${missing.join(', ')}`,
          fix: `sh scripts/fetch-model.sh <hf-repo> ${missing[0]} <files...>`,
        });
      } else {
        findings.push({ level: 'ok', message: `all ${wanted.length} referenced model(s) installed` });
      }
    }

    // --- noise, summarised rather than enumerated --------------------------
    // Sixty lines saying "this native binary is absent" is not diagnosis.
    // The count plus the names is the same information in one line.
    const absent = engines.filter((x) => !x.available);
    if (absent.length > 0) {
      findings.push({
        level: 'warn',
        message: `${absent.length} native engine(s) absent: ${absent.map((e) => e.engineId).join(', ')}`,
        fix: 'install only the one a recipe you want actually needs; `laima recipe list` shows which',
      });
    }
    const candidates = recipes.filter((x) => !isVerified(x));
    if (candidates.length > 0) {
      findings.push({
        level: 'warn',
        message: `${candidates.length} recipe(s) are CANDIDATE (declared, no qualification evidence here); run with --allow-candidate`,
        fix: 'laima recipe list --verified-only   # what is proven on this machine',
      });
    }
    if (profile.unknown.length > 0) {
      findings.push({
        level: 'warn',
        message: `could not measure: ${profile.unknown.join(', ')} — reported as unknown, never assumed compatible`,
      });
    }

    ctx.out.result('doctor', {
      profile,
      engines,
      counts: { recipes: recipes.length, verified: verified.length, runnable: runnable.length },
      runnableRecipes: runnable.map((r) => r.id),
      findings,
    }, {
      text: () => findings.map((f) => [
        `[${f.level.toUpperCase().padEnd(7)}] ${f.message}`,
        ...(f.fix ? [`           fix: ${f.fix}`] : []),
      ].join('\n')).join('\n'),
    });
  },
};

export const inferCommand: CommandDef = {
  name: 'infer',
  summary: 'Standalone inference without a project: input folder in, output folder out',
  flags: {
    input: { type: 'string', describe: 'Input directory', required: true, alias: 'i', placeholder: 'dir' },
    output: { type: 'string', describe: 'Output directory', required: true, alias: 'o', placeholder: 'dir' },
    target: { type: 'string', describe: 'Task id (alternative to --modality)', placeholder: 'taskId' },
    modality: { type: 'string', describe: 'Transformation to run, e.g. text-to-text', placeholder: 'from-to' },
    from: { type: 'string', describe: 'Source modality (with --to)', placeholder: 'modality' },
    to: { type: 'string', describe: 'Target modality (with --from)', placeholder: 'modality' },
    agent: { type: 'string', describe: 'Run through a coding agent: claude | codex', placeholder: 'name' },
    local: { type: 'boolean', describe: 'Force the local model, ignoring LAIMA_AGENT', default: false },
    prompt: { type: 'string', describe: 'Instructions passed to the recipe', placeholder: 'text' },
    'prompt-file': { type: 'string', describe: 'Read the prompt from a file', placeholder: 'path' },
    context: { type: 'string[]', describe: 'Reference directory: read, never transformed', placeholder: 'dir' },
    'input-type': { type: 'string', describe: 'Input modality, or "auto"', default: 'auto', placeholder: 'modality' },
    mode: { type: 'string', describe: 'batch | context | aggregate', default: 'batch', placeholder: 'mode' },
    recipe: { type: 'string', describe: 'Pin a recipe id', placeholder: 'recipeId' },
    'recipe-version': { type: 'string', describe: 'Version for the pinned recipe', placeholder: 'semver' },
    profile: { type: 'string', describe: 'Auto-selection profile', default: 'balanced', placeholder: 'profile' },
    parameters: { type: 'string', describe: 'JSON object of recipe parameters', placeholder: 'json' },
    'parameters-file': { type: 'string', describe: 'Path to a JSON file of parameters', placeholder: 'path' },
    include: { type: 'string[]', describe: 'Include glob(s)', placeholder: 'glob' },
    exclude: { type: 'string[]', describe: 'Exclude glob(s)', placeholder: 'glob' },
    recursive: { type: 'boolean', describe: 'Recurse into subdirectories', default: false },
    'allow-candidate': { type: 'boolean', describe: 'Permit unqualified recipes', default: false },
    'allow-script': { type: 'boolean', describe: 'Permit script steps to execute code from this project (review it first)', default: false },
  },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    // A standalone run still goes through the real project machinery — there is
    // no second execution path to drift out of sync (C04).
    const { mkdtemp } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const scratch = await mkdtemp(join(tmpdir(), 'laima-infer-'));

    const { createProject, saveProject, addStep } = await import('../../core/project/store.ts');
    const { makeStep } = await import('../../core/project/step-factory.ts');

    const { project, layout } = await createProject(scratch, 'infer', 'Standalone inference');
    const inputAbs = requireStr(args, 'input');
    const outputAbs = requireStr(args, 'output');

    // ---- target: either a task id or a modality, never both ---------------
    const modalityArg = normaliseModality({
      ...(str(args, 'modality') ? { modality: str(args, 'modality')! } : {}),
      ...(str(args, 'from') ? { from: str(args, 'from')! } : {}),
      ...(str(args, 'to') ? { to: str(args, 'to')! } : {}),
    });
    const targetArg = str(args, 'target');
    if (modalityArg && targetArg) {
      throw new LaimaError('E_INVALID_ARGUMENT', '--modality and --target select the same thing in two ways', {
        hint: 'Pass --modality text-to-image to let laima choose the task, or --target <taskId> to force one.',
      });
    }
    if (!modalityArg && !targetArg) {
      throw new LaimaError('E_INVALID_ARGUMENT', 'nothing to run: pass --modality or --target', {
        hint: 'e.g. --modality text-to-text, or --target summarization. `laima modality list --runnable` shows what works here.',
      });
    }
    // ---- agent selection -------------------------------------------------
    // An empty --agent is treated as absent, so `--agent ""` from a script
    // with an unset variable runs locally instead of failing.
    // --local always wins. LAIMA_AGENT lets a user who WANTS agent-by-default
    // opt in once, without that choice being imposed on anyone else:
    // agents cover 6 of 31 pairs, cost real money per call, and need an
    // authenticated account — a built-in default with those properties
    // would break 25 pairs and bill people who never asked.
    const forcedLocal = bool(args, 'local');
    const agentArg = forcedLocal ? '' : ((str(args, 'agent') ?? process.env.LAIMA_AGENT ?? '').trim());
    if (forcedLocal && str(args, 'agent')) {
      throw new LaimaError('E_INVALID_ARGUMENT', '--local and --agent contradict each other', {
        hint: 'Drop one. --local is for overriding LAIMA_AGENT on a single run.',
      });
    }
    const AGENT_ENGINES: Record<string, string> = { claude: 'claude-code', codex: 'codex' };
    if (agentArg && !AGENT_ENGINES[agentArg]) {
      throw new LaimaError('E_INVALID_ARGUMENT', `unknown agent "${agentArg}"`, {
        hint: `Known agents: ${Object.keys(AGENT_ENGINES).join(', ')}. Omit --agent to run locally.`,
      });
    }
    if (agentArg && str(args, 'recipe')) {
      throw new LaimaError('E_INVALID_ARGUMENT', '--agent and --recipe both choose the recipe', {
        hint: 'Pass --agent to let laima pick that agent\'s recipe, or --recipe to pin one exactly.',
      });
    }

    const resolution = modalityArg ? resolveModalityTask(modalityArg, str(args, 'mode') ?? 'batch') : null;
    const taskId = resolution ? resolution.task.id : targetArg!;
    if (resolution) ctx.out.diag(`modality ${modalityArg}: ${resolution.reason}`);

    let agentRecipe: string | null = null;
    if (agentArg) {
      const engineId = AGENT_ENGINES[agentArg]!;
      const pair = modalityArg ?? inferModalityOfTask(taskId);
      agentRecipe = pair ? agentRecipeFor(pair, engineId, str(args, 'mode') ?? 'batch') : null;
      if (!agentRecipe) {
        // An EXPLICIT --agent is a demand: refuse, because silently running
        // a different kind of model is not what was asked for. An
        // env-provided default is a PREFERENCE: fall back to local, since
        // agents reach 6 of 31 pairs and a preference must not break the
        // other 25. The distinction is announced either way.
        if (str(args, 'agent')) {
          throw new LaimaError('E_UNAVAILABLE',
            `${agentArg} has no recipe for ${pair ?? taskId}`, {
              hint: `Pairs ${agentArg} can run: ${agentModalities(engineId).join(', ') || 'none'}. Use --local to run this pair locally.`,
              details: { agent: agentArg, modality: pair ?? null, taskId },
            });
        }
        ctx.out.diag(`LAIMA_AGENT=${agentArg} does not cover ${pair ?? taskId}; running locally`);
      } else {
        ctx.out.diag(`agent ${agentArg}: recipe ${agentRecipe}`);
      }
    }

    // ---- prompt -----------------------------------------------------------
    if (str(args, 'prompt') && str(args, 'prompt-file')) {
      throw new LaimaError('E_INVALID_ARGUMENT', '--prompt and --prompt-file are mutually exclusive', {
        hint: 'Give the text inline, or point at a file — not both.',
      });
    }
    let prompt = str(args, 'prompt');
    const promptFile = str(args, 'prompt-file');
    if (promptFile) {
      const f = file(promptFile);
      if (!(await f.exists())) {
        throw new LaimaError('E_NOT_FOUND', `prompt file does not exist: ${promptFile}`);
      }
      prompt = await f.text();
    }

    // ---- context ----------------------------------------------------------
    // Verified eagerly: a reference folder that is silently dropped yields a
    // confident answer computed without half its material.
    const contextDirs: string[] = [];
    for (const dir of list(args, 'context') ?? []) {
      const abs = resolveAbs(dir);
      const st = await stat(abs).catch(() => null);
      if (!st) throw new LaimaError('E_INVALID_ARGUMENT', `context directory does not exist: ${dir}`);
      if (!st.isDirectory()) throw new LaimaError('E_INVALID_ARGUMENT', `context path is not a directory: ${dir}`);
      contextDirs.push(abs);
    }

    let parameters: Record<string, unknown> = {};
    if (str(args, 'parameters-file')) {
      parameters = await file(str(args, 'parameters-file')!).json() as Record<string, unknown>;
    } else if (str(args, 'parameters')) {
      try { parameters = JSON.parse(str(args, 'parameters')!) as Record<string, unknown>; }
      catch (e) { throw new LaimaError('E_INVALID_ARGUMENT', `--parameters is not valid JSON: ${(e as Error).message}`); }
    }

    const step = makeStep({
      id: 'infer',
      taskId,
      inputPath: inputAbs,
      ...(prompt ? { instructions: prompt } : {}),
      ...(contextDirs.length > 0 ? { context: contextDirs } : {}),
      modality: (str(args, 'input-type') ?? 'auto') as Modality | 'auto',
      mode: (str(args, 'mode') ?? 'batch') as never,
      outputDirectory: outputAbs,
      include: list(args, 'include'),
      exclude: list(args, 'exclude'),
      recursive: bool(args, 'recursive'),
      profile: (str(args, 'profile') ?? 'balanced') as never,
      ...(agentRecipe
        ? { recipeId: agentRecipe, recipeVersion: '0.1.0' }
        : {
          ...(str(args, 'recipe') ? { recipeId: str(args, 'recipe')! } : {}),
          ...(str(args, 'recipe-version') ? { recipeVersion: str(args, 'recipe-version')! } : {}),
        }),
      parameters,
      collision: 'new-run',
    });

    // An absolute input/output outside the scratch project is explicit and
    // intentional here, so the project-root containment check is applied to the
    // scratch dir only for relative paths.
    const withAbsolute = {
      ...step,
      input: { ...step.input, source: { kind: 'directory' as const, path: resolveAbs(inputAbs) } },
      output: { ...step.output, directory: resolveAbs(outputAbs) },
    };

    const saved = await saveProject(layout, addStep(project, withAbsolute), project.revision);
    const { runWorkflow: rw } = await import('../../core/run/workflow.ts');
    const result = await rw({
      project: saved, layout,
      allowCandidate: bool(args, 'allow-candidate'),
      allowScript: bool(args, 'allow-script'),
      signal: ctx.signal,
      onEvent: (e) => ctx.out.event(e),
    });

    if (result.failed > 0) {
      const first = result.outcomes.find((o) => o.state === 'failed')!;
      throw new LaimaError((first.error?.code ?? 'E_EXECUTION_FAILED') as 'E_EXECUTION_FAILED',
        first.error?.message ?? 'inference failed',
        { ...(first.error?.hint ? { hint: first.error.hint } : {}) });
    }

    const outcome = result.outcomes[0]!;
    // The run record is read back rather than reconstructed: reporting a
    // fingerprint the runner did not actually use would make caching
    // unfalsifiable from the outside.
    const record = outcome.runId ? await readRun(layout, outcome.runId).catch(() => null) : null;
    ctx.out.result('infer', {
      runId: outcome.runId,
      state: outcome.state,
      output: resolveAbs(outputAbs),
      projectRoot: layout.root,
      taskId,
      ...(modalityArg ? { modality: modalityArg } : {}),
      ...(record ? { fingerprint: record.fingerprint, inputFileCount: record.inputs.length } : {}),
    }, {
      text: () => `${outcome.state}: run ${outcome.runId} -> ${resolveAbs(outputAbs)}`,
    });
  },
};

/** The modality a task declares, when the caller used --target instead. */
function inferModalityOfTask(taskId: string): string | null {
  return getTask(taskId)?.modalityIds[0] ?? null;
}

/** Human-readable duration: ms under a second, else seconds, else m:ss. */
function fmtDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  return `${m}m${String(Math.round((ms % 60_000) / 1000)).padStart(2, '0')}s`;
}

function resolveAbs(p: string): string {
  return resolve(p);
}
