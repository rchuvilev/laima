import type { Step, Recipe, Artifact } from '../../contracts/types.ts';
import { canonicalJson, sha256File, sha256String } from '../fsx.ts';
import { runtimeVersion } from '../runtime-compat.ts';
import type { ScannedFile } from '../context/scanner.ts';

/**
 * Run fingerprint (W03).
 *
 * The fingerprint covers everything that can change a result:
 *   input file identities + CONTENT HASHES (not mtimes — a touched file with
 *   identical bytes must not invalidate downstream work, and an edited file
 *   with a preserved mtime must),
 *   the step configuration, the resolved recipe id/version, the engine
 *   version, converter/runtime versions, resolved parameters and the seed.
 *
 * Canonical JSON means key order can never change a fingerprint.
 */

export interface FingerprintInput {
  step: Step;
  recipe: Recipe;
  engineVersion: string;
  parameters: Record<string, unknown>;
  files: ScannedFile[];
  /**
   * Reference files from `step.input.context`. They are hashed by CONTENT for
   * the same reason inputs are: editing a glossary must invalidate the run,
   * otherwise a cached result silently ignores the new context (C07).
   */
  contextFiles?: ScannedFile[];
  upstreamArtifacts?: Artifact[];
  runtimeVersion?: string;
}

export interface FingerprintDetail {
  fingerprint: string;
  components: Record<string, unknown>;
}

export async function computeFingerprint(input: FingerprintInput): Promise<FingerprintDetail> {
  const fileIdentities: { path: string; bytes: number; sha256: string }[] = [];
  for (const file of input.files) {
    fileIdentities.push({
      path: file.relativePath,
      bytes: file.bytes,
      sha256: await sha256File(file.absolutePath),
    });
  }
  fileIdentities.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const contextIdentities: { path: string; bytes: number; sha256: string }[] = [];
  for (const file of input.contextFiles ?? []) {
    contextIdentities.push({
      path: file.relativePath,
      bytes: file.bytes,
      sha256: await sha256File(file.absolutePath),
    });
  }
  contextIdentities.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const upstream = (input.upstreamArtifacts ?? [])
    .map((a) => ({ id: a.id, sha256: a.sha256, portId: a.portId }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));

  const components = {
    // The step id and name are deliberately EXCLUDED: renaming a step must not
    // invalidate its result. Only things that change the output are included.
    stepInput: {
      source: input.step.input.source,
      modality: input.step.input.modality,
      mode: input.step.input.mode,
      recursive: input.step.input.recursive,
      include: [...input.step.input.include].sort(),
      exclude: [...input.step.input.exclude].sort(),
      instructions: input.step.input.instructions ?? null,
      roles: input.step.input.roles ?? null,
      context: input.step.input.context ?? null,
    },
    taskId: input.step.inference.taskId,
    recipeId: input.recipe.id,
    recipeVersion: input.recipe.version,
    engineId: input.recipe.engineId,
    engineVersion: input.engineVersion,
    modelVariantId: input.recipe.modelVariantId ?? null,
    preprocess: input.recipe.preprocess,
    postprocess: input.recipe.postprocess,
    parameters: input.parameters,
    outputFormats: [...input.step.output.formats].sort(),
    files: fileIdentities,
    contextFiles: contextIdentities,
    upstream,
    runtimeVersion: input.runtimeVersion ?? runtimeVersion(),
    fingerprintVersion: 1,
  };

  return { fingerprint: sha256String(canonicalJson(components)), components };
}
