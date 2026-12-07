/**
 * argv construction and shell quoting.
 *
 * Two jobs that must never be confused:
 *
 *  - `buildArgv` produces a string ARRAY. That is what actually reaches the
 *    CLI, as JSON on the transport's stdin. No quoting is involved because no
 *    shell is involved.
 *  - `shellJoin` produces a string for a HUMAN to read and copy (U07). It is
 *    also what quotes the fixed launcher path for `os.spawnProcess`, which
 *    takes a command string.
 *
 * The spec puts it bluntly: "JSON.stringify is not shell escaping". These are
 * the only two functions allowed to turn a list into a string.
 */

/**
 * Characters that are safe unquoted in every POSIX shell. Everything else gets
 * single-quoted, and embedded single quotes are closed/escaped/reopened — the
 * only POSIX-portable way, since a single-quoted string has no escapes at all.
 */
const SAFE = /^[A-Za-z0-9_@%+=:,./-]+$/;

export function shellQuotePosix(token: string): string {
  if (token.length === 0) return "''";
  if (SAFE.test(token)) return token;
  return `'${token.split("'").join(`'\\''`)}'`;
}

export function shellJoin(tokens: string[]): string {
  return tokens.map(shellQuotePosix).join(' ');
}

/** The display form of a command, as the user would type it in a terminal. */
export function displayCommand(argv: string[]): string {
  return `laima ${shellJoin(argv)}`;
}

// ---------------------------------------------------------------------------
// argv builders — the UI's whole vocabulary. Every one of these is a pure
// mapping from form state to flags; selection, persistence and execution all
// stay in the CLI (U07).
// ---------------------------------------------------------------------------

const flag = (name: string, value: string | undefined | null): string[] =>
  value === undefined || value === null || value === '' ? [] : [`--${name}`, value];

const toggle = (name: string, on: boolean): string[] => (on ? [`--${name}`] : []);

const repeated = (name: string, values: string[]): string[] =>
  values.flatMap((v) => (v.trim() === '' ? [] : [`--${name}`, v.trim()]));

export const cmd = {
  // --- catalog (read-only, no project needed) ------------------------------
  taskList: (): string[] => ['task', 'list'],
  recipeList: (): string[] => ['recipe', 'list'],
  engineList: (): string[] => ['engine', 'list'],
  engineDetect: (): string[] => ['engine', 'detect'],
  modalityList: (): string[] => ['modality', 'list'],
  systemInfo: (): string[] => ['system', 'info'],
  doctor: (): string[] => ['doctor'],

  recipeInspect: (id: string, version?: string): string[] => [
    'recipe', 'inspect', ...flag('id', id), ...flag('version', version),
  ],

  modelRecommend: (opts: { task: string; profile?: string; mode?: string }): string[] => [
    'model', 'recommend',
    ...flag('task', opts.task),
    ...flag('profile', opts.profile),
    ...flag('mode', opts.mode),
  ],

  // --- project -------------------------------------------------------------
  projectCreate: (opts: { project: string; name?: string; id?: string }): string[] => [
    'project', 'create', ...flag('project', opts.project), ...flag('name', opts.name), ...flag('id', opts.id),
  ],
  projectInspect: (project: string): string[] => ['project', 'inspect', ...flag('project', project)],
  projectValidate: (project: string): string[] => ['project', 'validate', ...flag('project', project)],
  projectRename: (project: string, name: string): string[] => [
    'project', 'rename', ...flag('project', project), ...flag('name', name),
  ],
  projectRecover: (project: string): string[] => ['project', 'recover', ...flag('project', project)],

  stepList: (project: string): string[] => ['step', 'list', ...flag('project', project)],

  stepAdd: (project: string, s: {
    id: string; task: string; name?: string; input?: string; fromStep?: string;
    output?: string; mode?: string; modality?: string; recipe?: string; recipeVersion?: string;
    profile?: string; formats?: string[]; recursive?: boolean;
  }): string[] => [
    'step', 'add',
    ...flag('project', project),
    ...flag('id', s.id),
    ...flag('task', s.task),
    ...flag('name', s.name),
    ...flag('input', s.input),
    ...flag('from-step', s.fromStep),
    ...flag('output', s.output),
    ...flag('mode', s.mode),
    ...flag('modality', s.modality),
    ...flag('recipe', s.recipe),
    ...flag('recipe-version', s.recipeVersion),
    ...flag('profile', s.profile),
    ...repeated('format', s.formats ?? []),
    ...toggle('recursive', s.recursive ?? false),
  ],

  stepUpdate: (project: string, id: string, patch: {
    name?: string; mode?: string; modality?: string; output?: string; collision?: string;
    recipe?: string; recipeVersion?: string; profile?: string; parameters?: string;
    instructions?: string; include?: string[]; exclude?: string[]; recursive?: boolean;
  }): string[] => [
    'step', 'update',
    ...flag('project', project),
    ...flag('id', id),
    ...flag('name', patch.name),
    ...flag('mode', patch.mode),
    ...flag('modality', patch.modality),
    ...flag('output', patch.output),
    ...flag('collision', patch.collision),
    ...flag('recipe', patch.recipe),
    ...flag('recipe-version', patch.recipeVersion),
    ...flag('profile', patch.profile),
    ...flag('parameters', patch.parameters),
    ...flag('instructions', patch.instructions),
    ...repeated('include', patch.include ?? []),
    ...repeated('exclude', patch.exclude ?? []),
    ...(patch.recursive === undefined ? [] : patch.recursive ? ['--recursive'] : ['--no-recursive']),
  ],

  stepRemove: (project: string, id: string): string[] => [
    'step', 'remove', ...flag('project', project), ...flag('id', id),
  ],
  stepMove: (project: string, id: string, to: number): string[] => [
    'step', 'move', ...flag('project', project), ...flag('id', id), '--to', String(to),
  ],
  stepDuplicate: (project: string, id: string, newId: string): string[] => [
    'step', 'duplicate', ...flag('project', project), ...flag('id', id), '--new-id', newId,
  ],
  stepEnable: (project: string, id: string, enabled: boolean): string[] => [
    'step', enabled ? 'enable' : 'disable', ...flag('project', project), ...flag('id', id),
  ],

  // --- context -------------------------------------------------------------
  contextScan: (opts: {
    input: string; recursive?: boolean; include?: string[]; exclude?: string[];
  }): string[] => [
    'context', 'scan',
    ...flag('input', opts.input),
    ...toggle('recursive', opts.recursive ?? false),
    ...repeated('include', opts.include ?? []),
    ...repeated('exclude', opts.exclude ?? []),
  ],

  // --- execution -----------------------------------------------------------
  run: (project: string, opts: {
    step?: string; from?: string; to?: string; outdated?: boolean; dryRun?: boolean;
    allowCandidate?: boolean; allowScript?: boolean; confirmReplace?: boolean;
  } = {}): string[] => [
    'run',
    ...flag('project', project),
    ...flag('step', opts.step),
    ...flag('from', opts.from),
    ...flag('to', opts.to),
    ...toggle('outdated', opts.outdated ?? false),
    ...toggle('dry-run', opts.dryRun ?? false),
    ...toggle('allow-candidate', opts.allowCandidate ?? false),
    ...toggle('allow-script', opts.allowScript ?? false),
    ...toggle('confirm-replace', opts.confirmReplace ?? false),
  ],

  runStatus: (project: string): string[] => ['run', 'status', ...flag('project', project)],
  runHistory: (project: string): string[] => ['run', 'history', ...flag('project', project)],
  artifactList: (project: string, runId: string): string[] => [
    'artifact', 'list', ...flag('project', project), ...flag('run', runId),
  ],
};
