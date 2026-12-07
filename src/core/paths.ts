import { homedir, tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute, sep } from 'node:path';
import { realpathSync } from 'node:fs';
import { LaimaError } from '../contracts/errors.ts';

/**
 * OS-appropriate application roots. LAIMA_HOME overrides everything, which is
 * what tests and portable installs use (ARCHITECTURE.md §2).
 * Nothing is ever written into the repository or application bundle.
 */
export function laimaHome(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.LAIMA_HOME;
  if (override && override.length > 0) return resolve(override);

  const platform = process.platform;
  if (platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'laima');
  if (platform === 'win32') {
    const appData = env.APPDATA || join(homedir(), 'AppData', 'Roaming');
    return join(appData, 'laima');
  }
  const xdg = env.XDG_DATA_HOME;
  return join(xdg && xdg.length > 0 ? xdg : join(homedir(), '.local', 'share'), 'laima');
}

export interface HomeLayout {
  root: string;
  settings: string;
  systemProfile: string;
  catalog: string;
  engines: string;
  models: string;
  downloads: string;
  benchmarks: string;
  locks: string;
  logs: string;
  cache: string;
}

export function homeLayout(env: NodeJS.ProcessEnv = process.env): HomeLayout {
  const root = laimaHome(env);
  return {
    root,
    settings: join(root, 'settings.json'),
    systemProfile: join(root, 'system-profile.json'),
    catalog: join(root, 'catalog'),
    engines: join(root, 'engines'),
    models: join(root, 'models'),
    downloads: join(root, 'downloads'),
    benchmarks: join(root, 'benchmarks'),
    locks: join(root, 'locks'),
    logs: join(root, 'logs'),
    cache: join(root, 'cache'),
  };
}

export const PROJECT_FILE = 'project.json';
export const PROJECT_META_DIR = '.laima';

export interface ProjectLayout {
  root: string;
  projectFile: string;
  metaDir: string;
  runsDir: string;
  locksDir: string;
  backupsDir: string;
}

export function projectLayout(root: string): ProjectLayout {
  const abs = resolve(root);
  const metaDir = join(abs, PROJECT_META_DIR);
  return {
    root: abs,
    projectFile: join(abs, PROJECT_FILE),
    metaDir,
    runsDir: join(metaDir, 'runs'),
    locksDir: join(metaDir, 'locks'),
    backupsDir: join(metaDir, 'backups'),
  };
}

/**
 * Accepts either a directory or a direct path to project.json, as required by
 * the canonical `--project <directory-or-project.json>` argument.
 */
export function resolveProjectRoot(arg: string): string {
  const abs = resolve(arg);
  return abs.endsWith(`${sep}${PROJECT_FILE}`) || abs.endsWith(`/${PROJECT_FILE}`)
    ? resolve(abs, '..')
    : abs;
}

// ---------------------------------------------------------------------------
// Path safety (S02): traversal and symlink escape defenses
// ---------------------------------------------------------------------------

/** True when `child` is inside `parent` (or equal), using lexical comparison. */
export function isInside(parent: string, child: string): boolean {
  const rel = relative(resolve(parent), resolve(child));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Resolve a user-supplied path against a root and refuse anything that escapes
 * it — lexically AND after realpath resolution, so a symlink pointing outside
 * is rejected too. Returns the resolved absolute path.
 *
 * A path that does not exist yet is still checked lexically and against the
 * realpath of its nearest existing ancestor.
 */
export function resolveWithin(root: string, candidate: string): string {
  const rootAbs = resolve(root);
  const abs = isAbsolute(candidate) ? resolve(candidate) : resolve(rootAbs, candidate);

  if (!isInside(rootAbs, abs)) {
    throw new LaimaError('E_PATH_FORBIDDEN', `path escapes the project root: ${candidate}`, {
      hint: `Resolved to ${abs}, which is outside ${rootAbs}. Use an explicit external-root authorization instead.`,
      details: { root: rootAbs, resolved: abs },
    });
  }

  const realRoot = safeRealpath(rootAbs);
  const realCandidate = realpathOfNearestExisting(abs);
  if (realRoot && realCandidate && !isInside(realRoot, realCandidate)) {
    throw new LaimaError('E_PATH_FORBIDDEN', `path escapes the project root through a symlink: ${candidate}`, {
      hint: `Real path ${realCandidate} is outside ${realRoot}.`,
      details: { root: realRoot, resolved: realCandidate },
    });
  }
  return abs;
}

function safeRealpath(p: string): string | null {
  try { return realpathSync(p); } catch { return null; }
}

function realpathOfNearestExisting(p: string): string | null {
  let current = resolve(p);
  const suffixes: string[] = [];
  for (let i = 0; i < 64; i++) {
    const real = safeRealpath(current);
    if (real) return suffixes.length ? join(real, ...suffixes.reverse()) : real;
    const parent = resolve(current, '..');
    if (parent === current) return null;
    suffixes.push(current.slice(parent.length + 1));
    current = parent;
  }
  return null;
}

/**
 * Resolve a path a user put in a step configuration.
 *
 * ARCHITECTURE.md §2 allows BOTH project-relative paths and "explicit external
 * absolute paths ... show portability warning for the latter". So:
 *
 *  - a RELATIVE path is confined to the project root. This keeps the traversal
 *    and symlink-escape defence (S02) exactly as strict as before: `../../etc`
 *    is still rejected.
 *  - an ABSOLUTE path is honoured as a deliberate choice by the user, and
 *    reported as non-portable so the project is known not to be relocatable.
 *
 * Without this distinction `laima infer`, which is defined as taking arbitrary
 * input and output folders, could never run at all.
 */
export interface ResolvedUserPath {
  path: string;
  external: boolean;
  warning: string | null;
}

export function resolveUserPath(root: string, candidate: string): ResolvedUserPath {
  if (!isAbsolute(candidate)) {
    return { path: resolveWithin(root, candidate), external: false, warning: null };
  }
  const abs = resolve(candidate);
  if (isInside(resolve(root), abs)) {
    return { path: abs, external: false, warning: null };
  }
  return {
    path: abs,
    external: true,
    warning: `"${candidate}" is outside the project root, so this project is not portable: moving or copying it will not move this path.`,
  };
}

export function tempRoot(): string {
  return join(tmpdir(), 'laima');
}
