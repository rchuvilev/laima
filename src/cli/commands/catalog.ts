import type { CommandDef } from '../router.ts';
import { parseArgs, requireStr, str, bool } from '../args.ts';
import { table } from '../output.ts';
import { LaimaError } from '../../contracts/errors.ts';
import { listTasks, getTask, taskFamilies } from '../../core/catalog/tasks.ts';
import { listRecipes, requireRecipe, isVerified } from '../../core/catalog/recipes.ts';
import { ENGINES } from '../../core/catalog/engines.ts';
import { runnableModalities } from '../../core/catalog/modality.ts';
import { buildSystemProfile, detectEngines } from '../../core/system/profile.ts';
import { rankRecipes, fmtBytes } from '../../core/ranking/rank.ts';
import type { Modality, RankingProfile, Mode } from '../../contracts/types.ts';

export const taskList: CommandDef = {
  name: 'task list',
  summary: 'List catalog tasks. A task listed here is not a claim that a runnable recipe exists.',
  flags: {
    family: { type: 'string', describe: 'Filter by family', placeholder: 'family' },
    'input-type': { type: 'string', describe: 'Filter by input modality', placeholder: 'modality' },
    mode: { type: 'string', describe: 'Filter by supported mode', placeholder: 'mode' },
  },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const tasks = listTasks({
      ...(str(args, 'family') ? { family: str(args, 'family')! } : {}),
      ...(str(args, 'input-type') ? { inputModality: str(args, 'input-type') as Modality } : {}),
      ...(str(args, 'mode') ? { mode: str(args, 'mode')! } : {}),
    });
    const rows = tasks.map((t) => {
      const recipes = listRecipes({ taskId: t.id });
      const verified = recipes.filter(isVerified).length;
      return {
        id: t.id, family: t.family, modes: t.modes.join(','),
        recipes: String(recipes.length),
        verified: verified > 0 ? String(verified) : 'none',
      };
    });
    ctx.out.result('task list', { tasks, families: taskFamilies(), count: tasks.length }, {
      text: () => `${table(rows, ['id', 'family', 'modes', 'recipes', 'verified'])}\n\n${tasks.length} task(s). "verified: none" means no qualified recipe exists yet — the task is visible, not runnable.`,
    });
  },
};

export const taskInspect: CommandDef = {
  name: 'task inspect',
  summary: 'Show the ports, modes and recipes of one task',
  flags: { id: { type: 'string', describe: 'Task id', required: true, placeholder: 'taskId' } },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const id = requireStr(args, 'id');
    const task = getTask(id);
    if (!task) {
      throw new LaimaError('E_NOT_FOUND', `no task "${id}"`, { hint: 'Run `laima task list` for valid ids.' });
    }
    const recipes = listRecipes({ taskId: id });
    ctx.out.result('task inspect', {
      task,
      recipes: recipes.map((r) => ({ id: r.id, version: r.version, engineId: r.engineId, verified: isVerified(r) })),
    }, {
      text: () => [
        `${task.title} (${task.id}) — family ${task.family}`,
        `  modes: ${task.modes.join(', ')}`,
        `  inputs:  ${task.inputs.map((p) => `${p.id}:${p.modality}${p.required ? '' : '?'}`).join(', ')}`,
        `  outputs: ${task.outputs.map((p) => `${p.id}:${p.modality}`).join(', ')}`,
        '',
        table(recipes.map((r) => ({
          recipe: r.id, version: r.version, engine: r.engineId,
          status: isVerified(r) ? 'verified' : 'candidate',
        })), ['recipe', 'version', 'engine', 'status']),
      ].join('\n'),
    });
  },
};

export const recipeList: CommandDef = {
  name: 'recipe list',
  summary: 'List recipes with their real qualification status',
  flags: {
    task: { type: 'string', describe: 'Filter by task id', placeholder: 'taskId' },
    engine: { type: 'string', describe: 'Filter by engine id', placeholder: 'engineId' },
    status: { type: 'string', describe: 'Filter by qualification status', placeholder: 'status' },
    'verified-only': { type: 'boolean', describe: 'Only recipes with real qualification evidence', default: false },
  },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    let recipes = listRecipes({
      ...(str(args, 'task') ? { taskId: str(args, 'task')! } : {}),
      ...(str(args, 'engine') ? { engineId: str(args, 'engine')! } : {}),
      ...(str(args, 'status') ? { status: str(args, 'status')! } : {}),
    });
    if (bool(args, 'verified-only')) recipes = recipes.filter(isVerified);

    ctx.out.result('recipe list', {
      recipes: recipes.map((r) => ({
        id: r.id, version: r.version, title: r.title, taskId: r.taskId,
        engineId: r.engineId, license: r.license,
        verified: isVerified(r),
        qualification: r.qualification,
      })),
      count: recipes.length,
    }, {
      text: () => `${table(recipes.map((r) => ({
        id: r.id, task: r.taskId, engine: r.engineId,
        status: isVerified(r) ? 'verified' : 'candidate',
      })), ['id', 'task', 'engine', 'status'])}\n\nCANDIDATE = declared but never smoke-tested here. It will not run without --allow-candidate.`,
    });
  },
};

export const recipeInspect: CommandDef = {
  name: 'recipe inspect',
  summary: 'Show one recipe including its parameter schema and qualification record',
  flags: {
    id: { type: 'string', describe: 'Recipe id', required: true, placeholder: 'recipeId' },
    version: { type: 'string', describe: 'Exact version (a mismatch is an error, never a substitution)', placeholder: 'semver' },
  },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const recipe = requireRecipe(requireStr(args, 'id'), str(args, 'version'));
    ctx.out.result('recipe inspect', { recipe, verified: isVerified(recipe) }, {
      text: () => [
        `${recipe.title}`,
        `  id:      ${recipe.id}@${recipe.version}`,
        `  task:    ${recipe.taskId}    engine: ${recipe.engineId}@${recipe.engineVersion}`,
        `  license: ${recipe.license}`,
        `  status:  ${isVerified(recipe) ? 'VERIFIED' : 'CANDIDATE'}`,
        ...recipe.qualification.map((q) =>
          `    ${q.status} on ${q.platform}; evidence: ${q.evidence.join(', ') || 'NONE'}; measured: ${q.measuredAt ?? 'never'}${q.notes ? `\n      ${q.notes}` : ''}`),
        `  memory:  ${recipe.estimatedPeakMemoryBytes === null ? 'unknown' : fmtBytes(recipe.estimatedPeakMemoryBytes)}`,
        `  params:  ${Object.keys(recipe.parameters.properties).join(', ') || '(none)'}`,
      ].join('\n'),
    });
  },
};

export const engineList: CommandDef = {
  name: 'engine list',
  summary: 'List known engines and whether they are actually present on this machine',
  flags: {},
  async run(ctx) {
    const detections = await detectEngines();
    ctx.out.result('engine list', { engines: detections }, {
      text: () => table(detections.map((d) => ({
        id: d.engineId, kind: d.kind,
        available: d.available ? 'yes' : 'no',
        version: d.version ?? '-',
        reason: d.reason ?? '',
      })), ['id', 'kind', 'available', 'version', 'reason']),
    });
  },
};

export const engineDetect = { ...engineList, name: 'engine detect', summary: 'Probe the filesystem for installed engines' } as CommandDef;

export const modalityList: CommandDef = {
  name: 'modality list',
  summary: 'List the modality transformations declared by the catalog',
  flags: {
    runnable: { type: 'boolean', describe: 'Only transformations with a verified recipe here', default: false },
  },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const onlyRunnable = bool(args, 'runnable');
    const ids = onlyRunnable
      ? runnableModalities()
      : [...new Set(listTasks().flatMap((t) => t.modalityIds))].sort();

    // Listing a transformation is NOT a claim that it runs: the engine may be
    // absent. The status column says which, so the two are never conflated.
    const rows = ids.map((id) => {
      const tasks = listTasks().filter((t) => t.modalityIds.includes(id));
      const recipes = tasks.flatMap((t) => listRecipes({ taskId: t.id }));
      const engines = [...new Set(recipes.map((r) => r.engineId))].sort();
      return {
        modality: id,
        status: recipes.some(isVerified) ? 'verified' : recipes.length > 0 ? 'candidate' : 'none',
        tasks: tasks.map((t) => t.id).join(','),
        engines: engines.join(',') || '-',
      };
    });

    ctx.out.result('modality list', { modalities: rows }, {
      text: () => [
        table(rows, ['modality', 'status', 'engines', 'tasks']),
        '',
        'verified = proven to run here. candidate = declared, engine unproven or absent. none = no recipe exists.',
      ].join('\n'),
    });
  },
};

export const modelRecommend: CommandDef = {
  name: 'model recommend',
  summary: 'Rank recipes for a task on THIS machine, with the reasons and the exclusions',
  flags: {
    task: { type: 'string', describe: 'Task id', required: true, placeholder: 'taskId' },
    profile: { type: 'string', describe: 'balanced | quality | speed | lightweight', default: 'balanced', placeholder: 'profile' },
    mode: { type: 'string', describe: 'Restrict to recipes supporting this mode', placeholder: 'mode' },
    'include-uninstalled': { type: 'boolean', describe: 'Also rank recipes whose engine is missing', default: true },
  },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const taskId = requireStr(args, 'task');
    if (!getTask(taskId)) throw new LaimaError('E_NOT_FOUND', `no task "${taskId}"`);

    const system = await buildSystemProfile();
    const engines = await detectEngines();
    const { ranked, excluded } = rankRecipes(listRecipes({ taskId }), {
      taskId,
      profile: (str(args, 'profile') ?? 'balanced') as RankingProfile,
      ...(str(args, 'mode') ? { mode: str(args, 'mode') as Mode } : {}),
      system, engines,
      allowUninstalled: bool(args, 'include-uninstalled'),
    });

    ctx.out.result('model recommend', { taskId, profile: str(args, 'profile'), ranked, excluded, system }, {
      text: () => {
        const lines: string[] = [];
        if (ranked.length === 0) {
          lines.push(`No candidate recipe is compatible with this machine for task "${taskId}".`);
        }
        ranked.forEach((r, i) => {
          lines.push(`#${i + 1} ${r.recipeId}@${r.version} — score ${r.score.total.toFixed(3)} (confidence: ${r.confidence})`);
          lines.push(`    ${r.verified ? 'VERIFIED' : 'CANDIDATE — not runnable without --allow-candidate'}, engine ${r.installed ? 'installed' : 'MISSING'}`);
          for (const e of r.explanation) lines.push(`    - ${e}`);
        });
        if (excluded.length > 0) {
          lines.push('', 'Excluded by hard constraints:');
          for (const e of excluded) lines.push(`  ${e.recipeId}: ${e.reason} — ${e.detail}`);
        }
        return lines.join('\n');
      },
    });
  },
};

export const modelList: CommandDef = {
  name: 'model list',
  summary: 'List model variants referenced by catalog recipes and whether weights are installed',
  flags: {},
  async run(ctx) {
    const variants = listRecipes()
      .filter((r) => r.modelVariantId)
      .map((r) => ({
        recipeId: r.id, modelVariantId: r.modelVariantId!, license: r.license,
        // No download machinery has been exercised in this build, so the only
        // honest answer is "not installed".
        installed: false,
        reason: 'no install has been performed by this build',
      }));
    ctx.out.result('model list', { models: variants }, {
      text: () => variants.length === 0
        ? 'No model weights are referenced by a runnable recipe yet.'
        : table(variants.map((v) => ({ recipe: v.recipeId, variant: v.modelVariantId, installed: 'no', license: v.license })),
          ['recipe', 'variant', 'installed', 'license']),
    });
  },
};

export const modelPlanInstall: CommandDef = {
  name: 'model plan-install',
  summary: 'Produce an installation plan. It downloads nothing and requires separate approval.',
  flags: { recipe: { type: 'string', describe: 'Recipe id', required: true, placeholder: 'recipeId' } },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const recipe = requireRecipe(requireStr(args, 'recipe'));
    const engine = ENGINES.find((e) => e.id === recipe.engineId);

    // M07: a plan binds exact versions, URLs, digests and bytes. The rule is
    // that laima must not INVENT those — not that it must refuse when it
    // genuinely has them. A dependency carrying source + revision + path +
    // bytes + sha256, each checked against the registry, is exactly the vetted
    // download set M07 asks for, and refusing it would be its own dishonesty:
    // the error would claim the data is missing while it sits in the record.
    //
    // Anything less than fully pinned still gets the refusal below.
    const pinned = recipe.dependencies.filter((d) =>
      d.kind === 'weights' && !!d.source && !!d.revision && d.revision !== 'main'
      && d.files.length > 0
      && d.files.every((f) => !!f.path && typeof f.bytes === 'number' && f.bytes > 0 && /^[0-9a-f]{64}$/.test(f.sha256 ?? '')));

    if (pinned.length > 0 && pinned.length === recipe.dependencies.length) {
      const downloads = pinned.flatMap((d) => d.files.map((f) => ({
        dependencyId: d.id,
        url: `${d.source}/resolve/${d.revision}/${f.path}`,
        path: f.path,
        bytes: f.bytes!,
        sha256: f.sha256!,
        license: d.license ?? null,
        // The digest was verified at the source registry; laima has not itself
        // downloaded the file, so integrity is "declared and verifiable",
        // never "already checked on this machine".
        integrity: 'sha256 pinned; verify after download',
      })));
      const totalBytes = downloads.reduce((a, d) => a + d.bytes, 0);

      ctx.out.result('model plan-install', {
        recipeId: recipe.id,
        engineId: recipe.engineId,
        downloads,
        totalBytes,
        // A plan is NOT a capability claim. The engine is still unqualified and
        // the recipe is still a candidate; downloading weights changes neither.
        engineMustBeInstalledByUser: true,
        engineSource: engine?.homepage ?? null,
        recipeVerified: isVerified(recipe),
        approvalRequired: true,
        note: 'This plan downloads nothing. The engine binary is not covered by it, and the recipe stays a candidate until it is qualified on this machine.',
      }, {
        text: () => [
          `Plan for ${recipe.id} (${fmtBytes(totalBytes)} across ${downloads.length} file(s)):`,
          ...downloads.map((d) => `  ${d.url}\n    ${fmtBytes(d.bytes)}  sha256:${d.sha256}  ${d.license ?? 'licence unknown'}`),
          `Engine "${recipe.engineId}" is NOT part of this plan — install it from ${engine?.homepage ?? 'its upstream project'}.`,
          'Nothing was downloaded. The recipe remains a candidate until qualified here.',
        ].join('\n'),
      });
      return;
    }

    // No vetted download set for this recipe: refuse rather than invent one.
    throw new LaimaError('E_UNAVAILABLE', `no vetted installation plan exists for recipe "${recipe.id}"`, {
      hint: [
        `Engine "${recipe.engineId}" (${engine?.title ?? 'unknown'}) must be installed by you, from ${engine?.homepage ?? 'its upstream project'}.`,
        'laima deliberately refuses to fabricate download URLs, revisions or checksums for weights it has not qualified.',
      ].join(' '),
      details: {
        recipeId: recipe.id,
        engineId: recipe.engineId,
        declaredDependencies: recipe.dependencies.length,
        license: recipe.license,
      },
    });
  },
};
