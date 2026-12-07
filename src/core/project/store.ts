import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Project, Step } from '../../contracts/types.ts';
import { PROJECT_SCHEMA_VERSION } from '../../contracts/types.ts';
import { LaimaError } from '../../contracts/errors.ts';
import { assertValidProject, validateProject, validateReferences, isValidId } from '../../contracts/validate.ts';
import { projectLayout, type ProjectLayout } from '../paths.ts';
import { ensureDir, pathExists, readJson, writeJsonAtomic } from '../fsx.ts';
import { withLock } from '../lock.ts';

export interface LoadedProject {
  project: Project;
  layout: ProjectLayout;
}

export async function loadProject(root: string): Promise<LoadedProject> {
  const layout = projectLayout(root);
  if (!(await pathExists(layout.projectFile))) {
    throw new LaimaError('E_NOT_FOUND', `no project.json in ${layout.root}`, {
      hint: 'Run `laima project create --project <dir> --name <name>` first.',
    });
  }
  const raw = await readJson(layout.projectFile);
  const project = assertValidProject(raw);
  return { project, layout };
}

export function newProject(id: string, name: string): Project {
  if (!isValidId(id)) {
    throw new LaimaError('E_INVALID_ARGUMENT', `invalid project id "${id}"`, {
      hint: 'Ids are lowercase machine identifiers: [a-z0-9][a-z0-9._-]{0,63}',
    });
  }
  return { schemaVersion: PROJECT_SCHEMA_VERSION, id, revision: 0, name, steps: [] };
}

export async function createProject(root: string, id: string, name: string): Promise<LoadedProject> {
  const layout = projectLayout(root);
  if (await pathExists(layout.projectFile)) {
    throw new LaimaError('E_CONFLICT', `a project already exists at ${layout.projectFile}`, {
      hint: 'Open it instead, or choose a different directory. laima never overwrites an existing project.',
    });
  }
  const project = newProject(id, name);
  await ensureDir(layout.root);
  await ensureDir(layout.runsDir);
  await ensureDir(layout.locksDir);
  await writeJsonAtomic(layout.projectFile, project);
  return { project, layout };
}

/**
 * Compare-and-swap save (P04). The caller passes the revision it read; if the
 * on-disk revision moved underneath us (another CLI process or the GUI wrote
 * first) we refuse with E_REVISION_CONFLICT rather than clobbering.
 *
 * The whole read-check-write runs under the project lock so two concurrent
 * savers cannot both pass the check.
 */
export async function saveProject(
  layout: ProjectLayout,
  next: Project,
  expectedRevision: number,
): Promise<Project> {
  const issues = validateProject(next);
  if (issues.length > 0) {
    throw new LaimaError('E_SCHEMA_INVALID', `refusing to save an invalid project (${issues.length} issue(s))`, {
      details: { issues },
      hint: issues.map((i) => `${i.path}: ${i.message}`).join('; '),
    });
  }
  const refIssues = validateReferences(next);
  if (refIssues.length > 0) {
    throw new LaimaError('E_SCHEMA_INVALID', `refusing to save a project with invalid references (${refIssues.length} issue(s))`, {
      details: { issues: refIssues },
      hint: refIssues.map((i) => `${i.path}: ${i.message}`).join('; '),
    });
  }

  return withLock(layout.locksDir, 'project', 'project.save', async () => {
    if (await pathExists(layout.projectFile)) {
      const current = await readJson<Project>(layout.projectFile);
      if (typeof current.revision === 'number' && current.revision !== expectedRevision) {
        throw new LaimaError(
          'E_REVISION_CONFLICT',
          `project changed on disk: expected revision ${expectedRevision}, found ${current.revision}`,
          {
            hint: 'Reload the project and re-apply your change. laima will not overwrite an external edit.',
            retryable: true,
            details: { expectedRevision, actualRevision: current.revision },
          },
        );
      }
    }
    const saved: Project = { ...next, revision: expectedRevision + 1 };
    await writeJsonAtomic(layout.projectFile, saved);
    return saved;
  });
}

/** Keeps a timestamped copy before a migration or other risky rewrite. */
export async function backupProject(layout: ProjectLayout): Promise<string> {
  await ensureDir(layout.backupsDir);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = join(layout.backupsDir, `project-${stamp}.json`);
  await copyFile(layout.projectFile, dest);
  return dest;
}

// ---------------------------------------------------------------------------
// Step operations (pure; the caller persists via saveProject)
// ---------------------------------------------------------------------------

export function findStep(project: Project, stepId: string): Step {
  const step = project.steps.find((s) => s.id === stepId);
  if (!step) {
    throw new LaimaError('E_NOT_FOUND', `no step "${stepId}" in project "${project.id}"`, {
      hint: `Known steps: ${project.steps.map((s) => s.id).join(', ') || '(none)'}`,
    });
  }
  return step;
}

export function addStep(project: Project, step: Step, position?: number): Project {
  if (project.steps.some((s) => s.id === step.id)) {
    throw new LaimaError('E_CONFLICT', `step "${step.id}" already exists`);
  }
  const steps = [...project.steps];
  const at = position === undefined ? steps.length : Math.max(0, Math.min(position, steps.length));
  steps.splice(at, 0, step);
  return { ...project, steps };
}

export function removeStep(project: Project, stepId: string): Project {
  findStep(project, stepId);
  const dependents = project.steps.filter(
    (s) => s.input.source.kind === 'step' && s.input.source.stepId === stepId,
  );
  if (dependents.length > 0) {
    throw new LaimaError('E_CONFLICT', `step "${stepId}" is referenced by: ${dependents.map((s) => s.id).join(', ')}`, {
      hint: 'Relink or remove the dependent steps first. Removing would leave dangling references.',
    });
  }
  return { ...project, steps: project.steps.filter((s) => s.id !== stepId) };
}

export function moveStep(project: Project, stepId: string, toIndex: number): Project {
  const from = project.steps.findIndex((s) => s.id === stepId);
  if (from < 0) findStep(project, stepId);
  const steps = [...project.steps];
  const [moved] = steps.splice(from, 1);
  steps.splice(Math.max(0, Math.min(toIndex, steps.length)), 0, moved!);
  const candidate: Project = { ...project, steps };
  const issues = validateReferences(candidate);
  if (issues.length > 0) {
    throw new LaimaError('E_CONFLICT', `reordering would break ${issues.length} reference(s)`, {
      details: { issues },
      hint: issues.map((i) => i.message).join('; ') + ' — relink the steps first.',
    });
  }
  return candidate;
}

export function updateStep(project: Project, stepId: string, patch: Partial<Step>): Project {
  const existing = findStep(project, stepId);
  if (patch.id !== undefined && patch.id !== stepId) {
    throw new LaimaError('E_INVALID_ARGUMENT', 'step id is immutable; duplicate the step instead');
  }
  const merged: Step = {
    ...existing,
    ...patch,
    input: patch.input ? { ...existing.input, ...patch.input } : existing.input,
    inference: patch.inference ? { ...existing.inference, ...patch.inference } : existing.inference,
    output: patch.output ? { ...existing.output, ...patch.output } : existing.output,
  };
  return { ...project, steps: project.steps.map((s) => (s.id === stepId ? merged : s)) };
}

export function duplicateStep(project: Project, stepId: string, newId: string): Project {
  const existing = findStep(project, stepId);
  if (!isValidId(newId)) throw new LaimaError('E_INVALID_ARGUMENT', `invalid step id "${newId}"`);
  const clone: Step = structuredClone(existing);
  clone.id = newId;
  clone.name = `${existing.name} (copy)`;
  const index = project.steps.findIndex((s) => s.id === stepId);
  return addStep(project, clone, index + 1);
}

/** Steps that transitively depend on `stepId` (W03 stale propagation). */
export function downstreamOf(project: Project, stepId: string): string[] {
  const out: string[] = [];
  const pending = [stepId];
  const seen = new Set<string>([stepId]);
  while (pending.length > 0) {
    const current = pending.shift()!;
    for (const step of project.steps) {
      const src = step.input.source;
      if (src.kind === 'step' && src.stepId === current && !seen.has(step.id)) {
        seen.add(step.id);
        out.push(step.id);
        pending.push(step.id);
      }
    }
  }
  return out;
}
