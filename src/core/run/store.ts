import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Run, RunState } from '../../contracts/types.ts';
import { ensureDir, pathExists, readJson, writeJsonAtomic, appendLine } from '../fsx.ts';
import { runPaths } from '../artifact/store.ts';
import { type ProjectLayout, resolveUserPath } from '../paths.ts';
import type { LaimaEvent } from '../../contracts/types.ts';

/**
 * Run history (W04). Run records are immutable once terminal; while a run is
 * active, events are appended to events.jsonl.
 */

const TERMINAL_STATES: RunState[] = ['succeeded', 'failed', 'cancelled', 'skipped'];

export function isTerminal(state: RunState): boolean {
  return TERMINAL_STATES.includes(state);
}

export async function writeRun(layout: ProjectLayout, run: Run): Promise<void> {
  const paths = runPaths(layout, run.id);
  await ensureDir(paths.dir);
  await writeJsonAtomic(paths.runJson, run);
}

export async function readRun(layout: ProjectLayout, runId: string): Promise<Run | null> {
  const paths = runPaths(layout, runId);
  if (!(await pathExists(paths.runJson))) return null;
  return readJson<Run>(paths.runJson);
}

export async function appendEvent(layout: ProjectLayout, runId: string, event: LaimaEvent): Promise<void> {
  await appendLine(runPaths(layout, runId).events, JSON.stringify(event));
}

export async function listRuns(layout: ProjectLayout): Promise<Run[]> {
  if (!(await pathExists(layout.runsDir))) return [];
  const ids = (await readdir(layout.runsDir)).sort().reverse();
  const runs: Run[] = [];
  for (const id of ids) {
    const run = await readRun(layout, id).catch(() => null);
    if (run) runs.push(run);
  }
  return runs;
}

/**
 * Recovery on startup (W04). A run still marked `running` or `queued` whose
 * process is gone did NOT succeed — it is recorded as failed with an explicit
 * interrupted reason. An interrupted run is never silently promoted.
 */
export async function recoverInterruptedRuns(layout: ProjectLayout): Promise<Run[]> {
  const recovered: Run[] = [];
  for (const run of await listRuns(layout)) {
    if (run.state !== 'running' && run.state !== 'queued') continue;
    const updated: Run = {
      ...run,
      state: 'failed',
      finishedAt: new Date().toISOString(),
      // Derived here, in the one place a run is finalised, so no caller has
      // to subtract ISO strings and none can disagree about the number.
      durationMs: Date.now() - Date.parse(run.startedAt),
      error: {
        code: 'E_EXECUTION_FAILED',
        message: 'run was interrupted (the process exited before reaching a terminal state)',
        hint: 'Re-run the step. Any staged output from the interrupted attempt was never published.',
        retryable: true,
      },
    };
    await writeRun(layout, updated);
    recovered.push(updated);
  }
  return recovered;
}

/**
 * Most recent SUCCESSFUL run for a step. Upstream references resolve through
 * this, never by scanning an output directory (ARCHITECTURE.md §2).
 */
export async function latestSuccessfulRun(layout: ProjectLayout, stepId: string): Promise<Run | null> {
  const runs = await listRuns(layout);
  const matching = runs
    .filter((r) => r.stepId === stepId && r.state === 'succeeded')
    .sort((a, b) => (a.finishedAt ?? a.startedAt) < (b.finishedAt ?? b.startedAt) ? 1 : -1);
  return matching[0] ?? null;
}

export async function latestRun(layout: ProjectLayout, stepId: string): Promise<Run | null> {
  const runs = await listRuns(layout);
  const matching = runs
    .filter((r) => r.stepId === stepId)
    .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
  return matching[0] ?? null;
}

export function outputDirFor(layout: ProjectLayout, stepOutputDirectory: string, runId: string, collision: string): string {
  // An absolute output directory is an explicit external destination and must
  // NOT be re-rooted under the project. `join(root, '/abs/path')` would
  // silently produce '<root>/abs/path' and write to the wrong place.
  const base = resolveUserPath(layout.root, stepOutputDirectory).path;
  return collision === 'new-run' ? join(base, runId) : base;
}
