import { basename, join } from 'node:path';
import { cp, readdir } from 'node:fs/promises';
import type { CommandDef, CommandContext } from '../router.ts';
import { parseArgs, requireStr, str, bool, list } from '../args.ts';
import { table } from '../output.ts';
import { LaimaError } from '../../contracts/errors.ts';
import { resolveProjectRoot, projectLayout } from '../../core/paths.ts';
import {
  createProject, loadProject, saveProject, addStep, removeStep, moveStep,
  updateStep, duplicateStep, findStep,
} from '../../core/project/store.ts';
import { makeStep } from '../../core/project/step-factory.ts';
import { validateProject, validateReferences } from '../../contracts/validate.ts';
import { ensureDir, pathExists, readJson, writeJsonAtomic } from '../../core/fsx.ts';
import { reportStaleness } from '../../core/run/workflow.ts';
import { recoverInterruptedRuns } from '../../core/run/store.ts';
import type { Mode, Modality, RankingProfile, CollisionPolicy } from '../../contracts/types.ts';

const PROJECT_FLAG = {
  project: { type: 'string', describe: 'Project directory or path to project.json', required: true, alias: 'p', placeholder: 'dir' },
} as const;

export const projectCreate: CommandDef = {
  name: 'project create',
  summary: 'Create a new project directory with a portable project.json',
  flags: {
    project: { type: 'string', describe: 'Directory to create the project in', required: true, alias: 'p', placeholder: 'dir' },
    name: { type: 'string', describe: 'Human-readable project name', placeholder: 'name' },
    id: { type: 'string', describe: 'Stable machine id (defaults to a slug of the directory name)', placeholder: 'id' },
  },
  async run(ctx: CommandContext) {
    const args = parseArgs(ctx.argv, this.flags!);
    const root = resolveProjectRoot(requireStr(args, 'project'));
    const name = str(args, 'name') ?? basename(root);
    const id = str(args, 'id') ?? slug(basename(root));
    const { project, layout } = await createProject(root, id, name);
    ctx.out.result('project create', { id: project.id, name: project.name, root: layout.root, projectFile: layout.projectFile }, {
      text: () => `Created project "${project.name}" (${project.id})\n  ${layout.projectFile}`,
    });
  },
};

export const projectInspect: CommandDef = {
  name: 'project inspect',
  summary: 'Show the project, its steps and their current run status',
  flags: { ...PROJECT_FLAG },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const { project, layout } = await loadProject(resolveProjectRoot(requireStr(args, 'project')));
    const staleness = await reportStaleness(project, layout);
    const byStep = new Map(staleness.map((s) => [s.stepId, s]));
    ctx.out.result('project inspect', {
      id: project.id, name: project.name, revision: project.revision, root: layout.root,
      steps: project.steps.map((s) => ({
        id: s.id, name: s.name, enabled: s.enabled, taskId: s.inference.taskId,
        source: s.input.source, mode: s.input.mode, output: s.output.directory,
        status: byStep.get(s.id)?.state ?? 'never-run',
        statusReason: byStep.get(s.id)?.reason ?? '',
      })),
    }, {
      text: () => [
        `${project.name} (${project.id}) revision ${project.revision}`,
        `  ${layout.root}`,
        '',
        table(project.steps.map((s, i) => ({
          '#': String(i + 1),
          id: s.id,
          task: s.inference.taskId,
          mode: s.input.mode,
          enabled: s.enabled ? 'yes' : 'no',
          status: byStep.get(s.id)?.state ?? 'never-run',
        })), ['#', 'id', 'task', 'mode', 'enabled', 'status']),
      ].join('\n'),
    });
  },
};

export const projectValidate: CommandDef = {
  name: 'project validate',
  summary: 'Validate project.json structurally and check step references',
  flags: { ...PROJECT_FLAG },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const layout = projectLayout(resolveProjectRoot(requireStr(args, 'project')));
    if (!(await pathExists(layout.projectFile))) {
      throw new LaimaError('E_NOT_FOUND', `no project.json in ${layout.root}`);
    }
    const raw = await readJson(layout.projectFile);
    const issues = validateProject(raw);
    const refIssues = issues.length === 0 ? validateReferences(raw as never) : [];
    const all = [...issues, ...refIssues];
    if (all.length > 0) {
      throw new LaimaError('E_SCHEMA_INVALID', `${all.length} validation issue(s)`, {
        details: { issues: all },
        hint: all.map((i) => `${i.path}: ${i.message}`).join('; '),
      });
    }
    ctx.out.result('project validate', { valid: true, issues: [] }, { text: () => 'Project is valid.' });
  },
};

export const projectRename: CommandDef = {
  name: 'project rename',
  summary: 'Change the display name of a project (the id stays stable)',
  flags: { ...PROJECT_FLAG, name: { type: 'string', describe: 'New display name', required: true, placeholder: 'name' } },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const { project, layout } = await loadProject(resolveProjectRoot(requireStr(args, 'project')));
    const saved = await saveProject(layout, { ...project, name: requireStr(args, 'name') }, project.revision);
    ctx.out.result('project rename', { id: saved.id, name: saved.name, revision: saved.revision }, {
      text: () => `Renamed to "${saved.name}" (revision ${saved.revision})`,
    });
  },
};

export const projectDuplicate: CommandDef = {
  name: 'project duplicate',
  summary: 'Copy a project to a new directory, optionally including context and results',
  flags: {
    ...PROJECT_FLAG,
    to: { type: 'string', describe: 'Destination directory', required: true, placeholder: 'dir' },
    id: { type: 'string', describe: 'Id for the copy', placeholder: 'id' },
    'include-context': { type: 'boolean', describe: 'Copy the context/ folders too', default: false },
    'include-results': { type: 'boolean', describe: 'Copy run history and published outputs too', default: false },
  },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const { project, layout } = await loadProject(resolveProjectRoot(requireStr(args, 'project')));
    const dest = resolveProjectRoot(requireStr(args, 'to'));
    if (await pathExists(join(dest, 'project.json'))) {
      throw new LaimaError('E_CONFLICT', `a project already exists at ${dest}`);
    }
    await ensureDir(dest);

    const includeContext = bool(args, 'include-context');
    const includeResults = bool(args, 'include-results');
    const copied: string[] = [];

    if (includeContext || includeResults) {
      for (const entry of await readdir(layout.root)) {
        // Never copied by default: run history, locks, and anything that could
        // hold weights or secrets. P05.
        if (entry === 'project.json') continue;
        if (entry === '.laima' && !includeResults) continue;
        if (entry !== '.laima' && !includeContext) continue;
        await cp(join(layout.root, entry), join(dest, entry), { recursive: true });
        copied.push(entry);
      }
    }

    const newId = str(args, 'id') ?? `${project.id}-copy`;
    await writeJsonAtomic(join(dest, 'project.json'), {
      ...project, id: newId, revision: 0, name: `${project.name} (copy)`,
    });
    ctx.out.result('project duplicate', {
      from: layout.root, to: dest, id: newId, copied,
      excluded: ['secrets (never copied)', 'model weights (never copied)',
        ...(includeContext ? [] : ['context folders']), ...(includeResults ? [] : ['run history and outputs'])],
    }, { text: () => `Duplicated to ${dest} as "${newId}"${copied.length ? `\n  copied: ${copied.join(', ')}` : '\n  (project.json only)'}` });
  },
};

export const projectMigrate: CommandDef = {
  name: 'project migrate',
  summary: 'Migrate project.json to the current schema version (a backup is written first)',
  flags: { ...PROJECT_FLAG },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const layout = projectLayout(resolveProjectRoot(requireStr(args, 'project')));
    const raw = await readJson<{ schemaVersion?: number }>(layout.projectFile);
    if (raw.schemaVersion === 1) {
      ctx.out.result('project migrate', { migrated: false, schemaVersion: 1 }, {
        text: () => 'Already at schemaVersion 1. Nothing to migrate.',
      });
      return;
    }
    if (typeof raw.schemaVersion === 'number' && raw.schemaVersion > 1) {
      throw new LaimaError('E_UNSUPPORTED_SCHEMA_VERSION',
        `project.json is schemaVersion ${raw.schemaVersion}; this build supports 1`, {
        hint: 'Upgrade laima. A newer project file is never downgraded automatically.',
      });
    }
    throw new LaimaError('E_SCHEMA_INVALID', `cannot migrate from schemaVersion ${String(raw.schemaVersion)}`, {
      hint: 'Only schemaVersion 1 exists so far; there is no earlier format to migrate from.',
    });
  },
};

export const projectRecover: CommandDef = {
  name: 'project recover',
  summary: 'Mark interrupted runs as failed so they are never mistaken for successes',
  flags: { ...PROJECT_FLAG },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const layout = projectLayout(resolveProjectRoot(requireStr(args, 'project')));
    const recovered = await recoverInterruptedRuns(layout);
    ctx.out.result('project recover', { recovered: recovered.map((r) => r.id) }, {
      text: () => recovered.length === 0
        ? 'No interrupted runs.'
        : `Marked ${recovered.length} interrupted run(s) as failed:\n${recovered.map((r) => `  ${r.id}`).join('\n')}`,
    });
  },
};

// ---------------------------------------------------------------------------
// step subcommands
// ---------------------------------------------------------------------------

export const stepList: CommandDef = {
  name: 'step list',
  summary: 'List the ordered steps of a project',
  flags: { ...PROJECT_FLAG },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const { project } = await loadProject(resolveProjectRoot(requireStr(args, 'project')));
    ctx.out.result('step list', { steps: project.steps }, {
      text: () => table(project.steps.map((s, i) => ({
        '#': String(i + 1), id: s.id, name: s.name, task: s.inference.taskId,
        input: s.input.source.kind === 'directory' ? s.input.source.path : `step:${s.input.source.stepId}`,
        output: s.output.directory,
      })), ['#', 'id', 'name', 'task', 'input', 'output']),
    });
  },
};

export const stepAdd: CommandDef = {
  name: 'step add',
  summary: 'Append a step to the workflow',
  flags: {
    ...PROJECT_FLAG,
    id: { type: 'string', describe: 'Stable step id', required: true, placeholder: 'id' },
    name: { type: 'string', describe: 'Display name', placeholder: 'name' },
    task: { type: 'string', describe: 'Task id (see `laima task list`)', required: true, placeholder: 'taskId' },
    input: { type: 'string', describe: 'Input directory, relative to the project root', placeholder: 'dir' },
    'from-step': { type: 'string', describe: 'Read the output of an earlier step instead of a directory', placeholder: 'stepId' },
    modality: { type: 'string', describe: 'Input modality, or "auto"', default: 'auto', placeholder: 'modality' },
    mode: { type: 'string', describe: 'batch | context | aggregate | stream', default: 'batch', placeholder: 'mode' },
    output: { type: 'string', describe: 'Output directory, relative to the project root', placeholder: 'dir' },
    format: { type: 'string[]', describe: 'Expected output format(s), e.g. txt,json', placeholder: 'ext' },
    include: { type: 'string[]', describe: 'Include glob(s)', placeholder: 'glob' },
    exclude: { type: 'string[]', describe: 'Exclude glob(s)', placeholder: 'glob' },
    recursive: { type: 'boolean', describe: 'Recurse into subdirectories', default: false },
    profile: { type: 'string', describe: 'Auto-selection profile: balanced | quality | speed | lightweight', default: 'balanced', placeholder: 'profile' },
    recipe: { type: 'string', describe: 'Pin an exact recipe id instead of auto-selecting', placeholder: 'recipeId' },
    'recipe-version': { type: 'string', describe: 'Version for the pinned recipe (required with --recipe)', placeholder: 'semver' },
    instructions: { type: 'string', describe: 'Free-text instructions passed to the recipe', placeholder: 'text' },
    collision: { type: 'string', describe: 'new-run | fail | replace-confirmed', default: 'new-run', placeholder: 'policy' },
    position: { type: 'number', describe: 'Insert at this 0-based position instead of appending', placeholder: 'n' },
  },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const { project, layout } = await loadProject(resolveProjectRoot(requireStr(args, 'project')));
    const step = makeStep({
      id: requireStr(args, 'id'),
      ...(str(args, 'name') ? { name: str(args, 'name')! } : {}),
      taskId: requireStr(args, 'task'),
      ...(str(args, 'input') ? { inputPath: str(args, 'input')! } : {}),
      ...(str(args, 'from-step') ? { fromStep: str(args, 'from-step')! } : {}),
      modality: (str(args, 'modality') ?? 'auto') as Modality | 'auto',
      mode: (str(args, 'mode') ?? 'batch') as Mode,
      ...(str(args, 'output') ? { outputDirectory: str(args, 'output')! } : {}),
      formats: list(args, 'format'),
      include: list(args, 'include'),
      exclude: list(args, 'exclude'),
      recursive: bool(args, 'recursive'),
      profile: (str(args, 'profile') ?? 'balanced') as RankingProfile,
      ...(str(args, 'recipe') ? { recipeId: str(args, 'recipe')! } : {}),
      ...(str(args, 'recipe-version') ? { recipeVersion: str(args, 'recipe-version')! } : {}),
      ...(str(args, 'instructions') ? { instructions: str(args, 'instructions')! } : {}),
      collision: (str(args, 'collision') ?? 'new-run') as CollisionPolicy,
    });
    const position = args.flags.position;
    const next = addStep(project, step, typeof position === 'number' ? position : undefined);
    const saved = await saveProject(layout, next, project.revision);
    ctx.out.result('step add', { step, revision: saved.revision }, {
      text: () => `Added step "${step.id}" (${saved.steps.length} total, revision ${saved.revision})`,
    });
  },
};

export const stepRemove: CommandDef = {
  name: 'step remove',
  summary: 'Remove a step (refused while other steps still reference it)',
  flags: { ...PROJECT_FLAG, id: { type: 'string', describe: 'Step id', required: true, placeholder: 'id' } },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const { project, layout } = await loadProject(resolveProjectRoot(requireStr(args, 'project')));
    const next = removeStep(project, requireStr(args, 'id'));
    const saved = await saveProject(layout, next, project.revision);
    ctx.out.result('step remove', { removed: requireStr(args, 'id'), revision: saved.revision }, {
      text: () => `Removed step "${requireStr(args, 'id')}" (revision ${saved.revision})`,
    });
  },
};

export const stepMove: CommandDef = {
  name: 'step move',
  summary: 'Reorder a step (refused when it would break a reference)',
  flags: {
    ...PROJECT_FLAG,
    id: { type: 'string', describe: 'Step id', required: true, placeholder: 'id' },
    to: { type: 'number', describe: 'Target 0-based position', required: true, placeholder: 'n' },
  },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const { project, layout } = await loadProject(resolveProjectRoot(requireStr(args, 'project')));
    const to = args.flags.to as number;
    const saved = await saveProject(layout, moveStep(project, requireStr(args, 'id'), to), project.revision);
    ctx.out.result('step move', { steps: saved.steps.map((s) => s.id), revision: saved.revision }, {
      text: () => `New order: ${saved.steps.map((s) => s.id).join(' > ')}`,
    });
  },
};

export const stepDuplicate: CommandDef = {
  name: 'step duplicate',
  summary: 'Duplicate a step under a new id',
  flags: {
    ...PROJECT_FLAG,
    id: { type: 'string', describe: 'Step id to copy', required: true, placeholder: 'id' },
    'new-id': { type: 'string', describe: 'Id for the copy', required: true, placeholder: 'id' },
  },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const { project, layout } = await loadProject(resolveProjectRoot(requireStr(args, 'project')));
    const saved = await saveProject(layout, duplicateStep(project, requireStr(args, 'id'), requireStr(args, 'new-id')), project.revision);
    ctx.out.result('step duplicate', { id: requireStr(args, 'new-id'), revision: saved.revision }, {
      text: () => `Duplicated as "${requireStr(args, 'new-id')}"`,
    });
  },
};

export const stepUpdate: CommandDef = {
  name: 'step update',
  summary: 'Change fields of an existing step',
  flags: {
    ...PROJECT_FLAG,
    id: { type: 'string', describe: 'Step id', required: true, placeholder: 'id' },
    name: { type: 'string', describe: 'New display name', placeholder: 'name' },
    mode: { type: 'string', describe: 'batch | context | aggregate | stream', placeholder: 'mode' },
    modality: { type: 'string', describe: 'Input modality or "auto"', placeholder: 'modality' },
    include: { type: 'string[]', describe: 'Replace the include globs', placeholder: 'glob' },
    exclude: { type: 'string[]', describe: 'Replace the exclude globs', placeholder: 'glob' },
    recursive: { type: 'boolean', describe: 'Recurse into subdirectories' },
    output: { type: 'string', describe: 'New output directory', placeholder: 'dir' },
    collision: { type: 'string', describe: 'new-run | fail | replace-confirmed', placeholder: 'policy' },
    recipe: { type: 'string', describe: 'Pin a recipe id', placeholder: 'recipeId' },
    'recipe-version': { type: 'string', describe: 'Version for the pinned recipe', placeholder: 'semver' },
    profile: { type: 'string', describe: 'Switch back to auto selection with this profile', placeholder: 'profile' },
    parameters: { type: 'string', describe: 'JSON object of recipe parameters', placeholder: 'json' },
    instructions: { type: 'string', describe: 'Replace the instructions text', placeholder: 'text' },
  },
  async run(ctx) {
    const args = parseArgs(ctx.argv, this.flags!);
    const { project, layout } = await loadProject(resolveProjectRoot(requireStr(args, 'project')));
    const id = requireStr(args, 'id');
    const existing = findStep(project, id);

    const input = { ...existing.input };
    if (str(args, 'mode')) input.mode = str(args, 'mode') as Mode;
    if (str(args, 'modality')) input.modality = str(args, 'modality') as Modality | 'auto';
    if (list(args, 'include').length > 0) input.include = list(args, 'include');
    if (list(args, 'exclude').length > 0) input.exclude = list(args, 'exclude');
    if (args.flags.recursive !== undefined) input.recursive = bool(args, 'recursive');
    if (str(args, 'instructions')) input.instructions = str(args, 'instructions')!;

    const output = { ...existing.output };
    if (str(args, 'output')) output.directory = str(args, 'output')!;
    if (str(args, 'collision')) output.collision = str(args, 'collision') as CollisionPolicy;

    const inference = { ...existing.inference };
    if (str(args, 'recipe')) {
      const version = str(args, 'recipe-version');
      if (!version) {
        throw new LaimaError('E_INVALID_ARGUMENT', '--recipe requires --recipe-version', {
          hint: 'Pinning without a version would let the model change underneath you (M05).',
        });
      }
      inference.selection = { kind: 'pinned', recipeId: str(args, 'recipe')!, version };
    } else if (str(args, 'profile')) {
      inference.selection = { kind: 'auto', profile: str(args, 'profile') as RankingProfile };
    }
    if (str(args, 'parameters')) {
      try {
        inference.parameters = JSON.parse(str(args, 'parameters')!) as Record<string, unknown>;
      } catch (err) {
        throw new LaimaError('E_INVALID_ARGUMENT', `--parameters is not valid JSON: ${(err as Error).message}`);
      }
    }

    const patch = { input, output, inference, ...(str(args, 'name') ? { name: str(args, 'name')! } : {}) };
    const saved = await saveProject(layout, updateStep(project, id, patch), project.revision);
    ctx.out.result('step update', { step: findStep(saved, id), revision: saved.revision }, {
      text: () => `Updated step "${id}" (revision ${saved.revision})`,
    });
  },
};

export const stepEnable = toggleStep('enable', true);
export const stepDisable = toggleStep('disable', false);

function toggleStep(verb: string, enabled: boolean): CommandDef {
  return {
    name: `step ${verb}`,
    summary: `${enabled ? 'Enable' : 'Disable'} a step`,
    flags: { ...PROJECT_FLAG, id: { type: 'string', describe: 'Step id', required: true, placeholder: 'id' } },
    async run(ctx) {
      const args = parseArgs(ctx.argv, this.flags!);
      const { project, layout } = await loadProject(resolveProjectRoot(requireStr(args, 'project')));
      const id = requireStr(args, 'id');
      const saved = await saveProject(layout, updateStep(project, id, { enabled }), project.revision);
      ctx.out.result(`step ${verb}`, { id, enabled, revision: saved.revision }, {
        text: () => `Step "${id}" is now ${enabled ? 'enabled' : 'disabled'}`,
      });
    },
  };
}

function slug(value: string): string {
  const s = value.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  return s.length > 0 && /^[a-z0-9]/.test(s) ? s : `project-${Date.now().toString(36)}`;
}
