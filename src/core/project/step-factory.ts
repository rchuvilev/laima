import type { Step, Mode, Modality, RankingProfile, CollisionPolicy } from '../../contracts/types.ts';
import { LaimaError } from '../../contracts/errors.ts';
import { isValidId } from '../../contracts/validate.ts';

export interface NewStepOptions {
  id: string;
  name?: string;
  taskId: string;
  inputPath?: string;
  fromStep?: string;
  modality?: Modality | 'auto';
  mode?: Mode;
  outputDirectory?: string;
  formats?: string[];
  profile?: RankingProfile;
  recipeId?: string;
  recipeVersion?: string;
  instructions?: string;
  context?: string[];
  include?: string[];
  exclude?: string[];
  recursive?: boolean;
  collision?: CollisionPolicy;
  parameters?: Record<string, unknown>;
}

export function makeStep(opts: NewStepOptions): Step {
  if (!isValidId(opts.id)) {
    throw new LaimaError('E_INVALID_ARGUMENT', `invalid step id "${opts.id}"`, {
      hint: 'Ids are lowercase machine identifiers: [a-z0-9][a-z0-9._-]{0,63}',
    });
  }
  if (opts.inputPath && opts.fromStep) {
    throw new LaimaError('E_INVALID_ARGUMENT', 'a step takes either --input (directory) or --from-step, not both');
  }
  if (!opts.inputPath && !opts.fromStep) {
    throw new LaimaError('E_INVALID_ARGUMENT', 'a step requires --input <directory> or --from-step <stepId>');
  }
  if (opts.recipeId && !opts.recipeVersion) {
    throw new LaimaError('E_INVALID_ARGUMENT', 'pinning a recipe requires --recipe-version (M05: pinned models never change silently)');
  }

  return {
    id: opts.id,
    name: opts.name ?? opts.id,
    enabled: true,
    input: {
      source: opts.fromStep
        ? { kind: 'step', stepId: opts.fromStep }
        : { kind: 'directory', path: opts.inputPath! },
      modality: opts.modality ?? 'auto',
      mode: opts.mode ?? 'batch',
      recursive: opts.recursive ?? false,
      include: opts.include ?? [],
      exclude: opts.exclude ?? [],
      ...(opts.instructions ? { instructions: opts.instructions } : {}),
      ...(opts.context && opts.context.length > 0 ? { context: opts.context } : {}),
    },
    inference: {
      taskId: opts.taskId,
      selection: opts.recipeId
        ? { kind: 'pinned', recipeId: opts.recipeId, version: opts.recipeVersion! }
        : { kind: 'auto', profile: opts.profile ?? 'balanced' },
      parameters: opts.parameters ?? {},
    },
    output: {
      directory: opts.outputDirectory ?? `output/${opts.id}`,
      formats: opts.formats ?? [],
      collision: opts.collision ?? 'new-run',
    },
  };
}
