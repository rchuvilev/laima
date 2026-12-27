import type { Task } from '../../contracts/types.ts';
import { LaimaError } from '../../contracts/errors.ts';
import { listTasks } from './tasks.ts';
import { listRecipes, isVerified } from './recipes.ts';

/**
 * Modality-first task resolution.
 *
 * `--target <taskId>` requires knowing the catalog by heart. The product
 * promise is "run any modality, format to format, with a prompt", so a user
 * should be able to say `--modality text-to-text` and have laima pick the
 * task. Resolution is deliberately NOT a silent best-effort:
 *
 *  - an unknown modality is refused with the known ones (E_INVALID_ARGUMENT),
 *  - a known modality with no runnable recipe is refused as E_UNAVAILABLE
 *    WITH the reason, because "declared in the catalog" never meant "runs
 *    here" (see `task list`: 56 tasks, 5 verified).
 *
 * Preference order is verified > candidate > none, so the default path picks
 * something that actually executes on this machine when one exists.
 */

export function knownModalities(): string[] {
  return [...new Set(listTasks().flatMap((t) => t.modalityIds))].sort();
}

export interface ModalityResolution {
  task: Task;
  /** Why this task was chosen, shown verbatim so the choice is auditable. */
  reason: string;
  verified: boolean;
}

/**
 * Tasks declaring this modality, best-runnable first.
 *
 * `mode` is part of the choice, not an afterthought: `merge` carries a
 * verified recipe for text-to-text but only in `aggregate`, so ranking it
 * first for a default `batch` run produced a task that resolved and then
 * refused to execute ("mode-unsupported"). Scoring must therefore ask
 * whether a recipe is runnable IN THE REQUESTED MODE.
 */
export function tasksForModality(modalityId: string, mode?: string): Task[] {
  return listTasks()
    .filter((t) => t.modalityIds.includes(modalityId))
    .sort((a, b) => score(b, mode) - score(a, mode));
}

function score(task: Task, mode?: string): number {
  if (mode && !task.modes.includes(mode as never)) return 0;
  const recipes = listRecipes({ taskId: task.id })
    .filter((r) => !mode || r.modes.includes(mode as never));
  if (recipes.some(isVerified)) return 3;
  if (recipes.length > 0) return 2;
  return 0;
}

export function normaliseModality(input: { modality?: string; from?: string; to?: string }): string | null {
  if (input.modality) return input.modality;
  if (input.from && input.to) return `${input.from}-to-${input.to}`;
  if (input.from || input.to) {
    throw new LaimaError('E_INVALID_ARGUMENT', '--from and --to must be given together', {
      hint: 'Use --from text --to image, or the single form --modality text-to-image.',
    });
  }
  return null;
}

/**
 * The recipe that runs a modality pair on a given agent engine.
 *
 * Returns null when that agent has no recipe for the pair, so the caller can
 * say "claude cannot do image-to-mask" rather than silently falling back to a
 * local model the user did not ask for — a silent fallback would bill nothing
 * and produce a different kind of answer, which is the worst of both.
 */
export function agentRecipeFor(modalityId: string, engineId: string, mode?: string): string | null {
  for (const task of tasksForModality(modalityId, mode)) {
    const hit = listRecipes({ taskId: task.id, engineId })
      .find((r) => !mode || r.modes.includes(mode as never));
    if (hit) return hit.id;
  }
  return null;
}

/** Modality pairs a given agent engine can run at all. */
export function agentModalities(engineId: string): string[] {
  const out = new Set<string>();
  for (const task of listTasks()) {
    if (listRecipes({ taskId: task.id, engineId }).length > 0) {
      for (const m of task.modalityIds) out.add(m);
    }
  }
  return [...out].sort();
}

export function resolveModalityTask(modalityId: string, mode?: string): ModalityResolution {
  const known = knownModalities();
  if (!known.includes(modalityId)) {
    throw new LaimaError('E_INVALID_ARGUMENT', `unknown modality "${modalityId}"`, {
      hint: `Known modalities: ${known.join(', ')}`,
      details: { known },
    });
  }

  const candidates = tasksForModality(modalityId, mode);
  if (candidates.length === 0) {
    // A modality is only ever listed because some task declares it, so this
    // is unreachable through `knownModalities`; it stays as a guard rather
    // than an assumption.
    throw new LaimaError('E_UNAVAILABLE', `no task declares modality "${modalityId}"`);
  }

  const best = candidates[0]!;
  const recipes = listRecipes({ taskId: best.id })
    .filter((r) => !mode || r.modes.includes(mode as never));
  const verified = recipes.some(isVerified);

  if (recipes.length === 0) {
    // Distinguish "nothing implements this at all" from "nothing implements
    // it in THIS mode": the second is fixable by the caller, the first is not.
    const anyMode = listRecipes({ taskId: best.id });
    const modeOnly = mode && anyMode.length > 0;
    throw new LaimaError('E_UNAVAILABLE',
      modeOnly
        ? `modality "${modalityId}" has no recipe for mode "${mode}" on this machine`
        : `modality "${modalityId}" has no recipe on this machine`,
      {
        hint: modeOnly
          ? `Task "${best.id}" implements it only in: ${[...new Set(anyMode.flatMap((r) => r.modes))].join(', ')}. `
            + `Re-run with --mode <one of those>.`
          : `The catalog declares it via task "${best.id}", but no recipe implements it yet. `
            + `Run \`laima modality list --runnable\` to see what actually executes here.`,
        details: { modalityId, taskId: best.id, mode: mode ?? null, candidateTasks: candidates.map((t) => t.id) },
      });
  }

  return {
    task: best,
    verified,
    reason: verified
      ? `task "${best.id}" has a verified recipe for ${modalityId}`
      : `task "${best.id}" implements ${modalityId}, but only with candidate recipes`,
  };
}

/** Modalities that have at least one verified recipe on this machine. */
export function runnableModalities(): string[] {
  const out = new Set<string>();
  for (const task of listTasks()) {
    if (listRecipes({ taskId: task.id }).some(isVerified)) {
      for (const m of task.modalityIds) out.add(m);
    }
  }
  return [...out].sort();
}
