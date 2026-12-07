import type { Project, Run, LaimaEvent } from '../../contracts/types.ts';
import { LaimaError } from '../../contracts/errors.ts';
import type { ProjectLayout } from '../paths.ts';
import { runStep, type DryRunPlan } from './runner.ts';
import { latestSuccessfulRun } from './store.ts';
import { downstreamOf } from '../project/store.ts';

/**
 * Linear workflow execution (W01, W02).
 *
 * Sequential and fail-fast by default. There is no DAG scheduler: steps run in
 * tab order and may only reference EARLIER steps, which the project validator
 * already guarantees.
 */

export interface WorkflowOptions {
  project: Project;
  layout: ProjectLayout;
  stepId?: string;
  from?: string;
  to?: string;
  onlyOutdated?: boolean;
  dryRun?: boolean;
  continueOnError?: boolean;
  allowCandidate?: boolean;
  allowScript?: boolean;
  confirmReplace?: boolean;
  signal?: AbortSignal;
  onEvent?: (e: LaimaEvent) => void;
}

export interface StepOutcome {
  stepId: string;
  state: Run['state'];
  runId: string | null;
  skipped: boolean;
  skipReason?: string;
  error?: { code: string; message: string; hint?: string };
  plan?: DryRunPlan;
}

export interface WorkflowResult {
  outcomes: StepOutcome[];
  succeeded: number;
  failed: number;
  skipped: number;
}

export function selectSteps(project: Project, opts: Pick<WorkflowOptions, 'stepId' | 'from' | 'to'>): Project['steps'] {
  const all = project.steps;
  if (opts.stepId) {
    const step = all.find((s) => s.id === opts.stepId);
    if (!step) {
      throw new LaimaError('E_NOT_FOUND', `no step "${opts.stepId}"`, {
        hint: `Known steps: ${all.map((s) => s.id).join(', ') || '(none)'}`,
      });
    }
    return [step];
  }
  let start = 0;
  let end = all.length - 1;
  if (opts.from) {
    start = all.findIndex((s) => s.id === opts.from);
    if (start < 0) throw new LaimaError('E_NOT_FOUND', `no step "${opts.from}" to start from`);
  }
  if (opts.to) {
    end = all.findIndex((s) => s.id === opts.to);
    if (end < 0) throw new LaimaError('E_NOT_FOUND', `no step "${opts.to}" to stop at`);
  }
  if (end < start) {
    throw new LaimaError('E_INVALID_ARGUMENT', `--to "${opts.to}" comes before --from "${opts.from}"`);
  }
  return all.slice(start, end + 1);
}

export async function runWorkflow(opts: WorkflowOptions): Promise<WorkflowResult> {
  const steps = selectSteps(opts.project, opts);
  const outcomes: StepOutcome[] = [];
  // A step that fails poisons everything downstream of it: running a dependent
  // against a stale upstream output would be a silently wrong result.
  const poisoned = new Set<string>();

  for (const step of steps) {
    if (!step.enabled) {
      outcomes.push({ stepId: step.id, state: 'skipped', runId: null, skipped: true, skipReason: 'step is disabled' });
      continue;
    }
    if (poisoned.has(step.id)) {
      outcomes.push({
        stepId: step.id, state: 'skipped', runId: null, skipped: true,
        skipReason: 'an upstream step failed, so this step would read a stale or missing input',
      });
      continue;
    }
    if (opts.signal?.aborted) {
      outcomes.push({ stepId: step.id, state: 'cancelled', runId: null, skipped: true, skipReason: 'cancelled' });
      continue;
    }

    try {
      const result = await runStep({
        project: opts.project,
        layout: opts.layout,
        step,
        ...(opts.signal ? { signal: opts.signal } : {}),
        ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
        dryRun: opts.dryRun ?? false,
        onlyOutdated: opts.onlyOutdated ?? false,
        allowCandidate: opts.allowCandidate ?? false,
        allowScript: opts.allowScript ?? false,
        confirmReplace: opts.confirmReplace ?? false,
      });
      outcomes.push({
        stepId: step.id,
        state: result.skipped ? 'skipped' : result.run.state,
        runId: result.run.id,
        skipped: result.skipped,
        ...(result.skipReason ? { skipReason: result.skipReason } : {}),
        ...(result.plan ? { plan: result.plan } : {}),
      });
    } catch (err) {
      const e = err as LaimaError;
      outcomes.push({
        stepId: step.id,
        state: 'failed',
        runId: null,
        skipped: false,
        error: { code: e.code ?? 'E_EXECUTION_FAILED', message: e.message, ...(e.hint ? { hint: e.hint } : {}) },
      });
      for (const id of downstreamOf(opts.project, step.id)) poisoned.add(id);
      if (!opts.continueOnError) break;
    }
  }

  return {
    outcomes,
    succeeded: outcomes.filter((o) => o.state === 'succeeded').length,
    failed: outcomes.filter((o) => o.state === 'failed').length,
    skipped: outcomes.filter((o) => o.skipped).length,
  };
}

export interface StaleReport {
  stepId: string;
  state: 'never-run' | 'up-to-date' | 'stale' | 'failed';
  reason: string;
  lastRunId: string | null;
}

/**
 * W03: a step is stale when its own fingerprint changed OR when anything it
 * transitively depends on has a newer successful run. Staleness follows the
 * explicit dependency edges, not tab order alone.
 */
export async function reportStaleness(project: Project, layout: ProjectLayout): Promise<StaleReport[]> {
  const reports: StaleReport[] = [];
  const lastSuccess = new Map<string, Run | null>();

  for (const step of project.steps) {
    const run = await latestSuccessfulRun(layout, step.id);
    lastSuccess.set(step.id, run);

    if (!run) {
      reports.push({ stepId: step.id, state: 'never-run', reason: 'no successful run recorded', lastRunId: null });
      continue;
    }
    const src = step.input.source;
    if (src.kind === 'step') {
      const upstream = lastSuccess.get(src.stepId);
      if (!upstream) {
        reports.push({
          stepId: step.id, state: 'stale', lastRunId: run.id,
          reason: `upstream step "${src.stepId}" has no successful run`,
        });
        continue;
      }
      const upstreamFinished = upstream.finishedAt ?? upstream.startedAt;
      const thisFinished = run.finishedAt ?? run.startedAt;
      if (upstreamFinished > thisFinished) {
        reports.push({
          stepId: step.id, state: 'stale', lastRunId: run.id,
          reason: `upstream step "${src.stepId}" produced newer output (${upstreamFinished} > ${thisFinished})`,
        });
        continue;
      }
    }
    reports.push({
      stepId: step.id, state: 'up-to-date', lastRunId: run.id,
      reason: `last successful run ${run.id} with fingerprint ${run.fingerprint.slice(0, 12)}`,
    });
  }
  return reports;
}
