import type { Recipe, SystemRequirements, Qualification, JsonSchema } from '../../contracts/types.ts';
import { getTask } from './tasks.ts';
import { LaimaError } from '../../contracts/errors.ts';

/**
 * Recipe registry (M09).
 *
 * The HONEST rule enforced here and tested in tests/contract/catalog.test.ts:
 *   qualification.status === 'verified'  REQUIRES at least one evidence entry
 *                                        and a measuredAt date.
 * A recipe with no evidence is `candidate` and the CLI/UI must present it as
 * not-runnable-yet rather than as a working option. No recipe in this file
 * claims `verified` for an engine that has not been smoke-tested here.
 */

const ANY_PLATFORM: SystemRequirements = {
  os: ['darwin', 'linux', 'win32'],
  arch: ['arm64', 'x64'],
  backends: ['cpu'],
  minMemoryBytes: 64 * 1024 * 1024,
  minDiskBytes: 16 * 1024 * 1024,
  requiresNetworkAtRuntime: false,
};

/** Qualification of the builtin recipes: measured by the integration suite. */
const verifiedBuiltin = (evidence: string): Qualification[] => [{
  status: 'verified',
  platform: 'any (pure TypeScript, no native engine)',
  evidence: [evidence],
  measuredAt: '2026-12-07',
  notes: 'Deterministic utility. Verified by the committed integration test, not by a vendor claim.',
}];

/** Everything that needs an unverified third-party engine or weights. */
const candidateQual = (notes: string): Qualification[] => [{
  status: 'candidate',
  platform: 'unqualified',
  evidence: [],
  measuredAt: null,
  notes,
}];

const NO_PARAMS: JsonSchema = { type: 'object', properties: {}, additionalProperties: false };

// ---------------------------------------------------------------------------
// Builtin, actually-runnable recipes (R04 — same contract, no model weights)
// ---------------------------------------------------------------------------

const BUILTIN: Recipe[] = [
  {
    id: 'builtin-chunk-text',
    version: '1.0.0',
    title: 'Chunk text by characters with overlap',
    taskId: 'chunk',
    modalityId: 'text-to-json',
    engineId: 'builtin',
    engineVersion: '1.0.0',
    inputs: getTask('chunk')!.inputs,
    outputs: getTask('chunk')!.outputs,
    modes: ['batch'],
    requirements: ANY_PLATFORM,
    dependencies: [],
    parameters: {
      type: 'object',
      properties: {
        size: { type: 'integer', title: 'Chunk size (characters)', default: 1000, minimum: 1, maximum: 1_000_000 },
        overlap: { type: 'integer', title: 'Overlap (characters)', default: 100, minimum: 0, maximum: 1_000_000 },
      },
      additionalProperties: false,
    },
    preprocess: [],
    postprocess: [],
    adapterId: 'builtin',
    license: 'MIT',
    qualification: verifiedBuiltin('tests/integration/run-pipeline.test.ts'),
    qualityPrior: 1,
    speedPrior: 1,
    estimatedPeakMemoryBytes: 64 * 1024 * 1024,
  },
  {
    id: 'builtin-merge-text',
    version: '1.0.0',
    title: 'Merge text files in deterministic order',
    taskId: 'merge',
    modalityId: 'text-to-text',
    engineId: 'builtin',
    engineVersion: '1.0.0',
    inputs: getTask('merge')!.inputs,
    outputs: getTask('merge')!.outputs,
    modes: ['aggregate'],
    requirements: ANY_PLATFORM,
    dependencies: [],
    parameters: {
      type: 'object',
      properties: {
        separator: { type: 'string', title: 'Separator between parts', default: '\n\n' },
        header: { type: 'boolean', title: 'Write a per-file header', default: true },
      },
      additionalProperties: false,
    },
    preprocess: [],
    postprocess: [],
    adapterId: 'builtin',
    license: 'MIT',
    qualification: verifiedBuiltin('tests/integration/run-pipeline.test.ts'),
    qualityPrior: 1,
    speedPrior: 1,
    estimatedPeakMemoryBytes: 64 * 1024 * 1024,
  },
  {
    id: 'builtin-index-folder',
    version: '1.0.0',
    title: 'Index a folder into a JSON manifest',
    taskId: 'index',
    modalityId: 'mixed-to-json',
    engineId: 'builtin',
    engineVersion: '1.0.0',
    inputs: getTask('index')!.inputs,
    outputs: getTask('index')!.outputs,
    modes: ['aggregate'],
    requirements: ANY_PLATFORM,
    dependencies: [],
    parameters: {
      type: 'object',
      properties: {
        hash: { type: 'boolean', title: 'Include SHA-256 of each file', default: true },
      },
      additionalProperties: false,
    },
    preprocess: [],
    postprocess: [],
    adapterId: 'builtin',
    license: 'MIT',
    qualification: verifiedBuiltin('tests/integration/run-pipeline.test.ts'),
    qualityPrior: 1,
    speedPrior: 1,
    estimatedPeakMemoryBytes: 64 * 1024 * 1024,
  },
  {
    id: 'builtin-extract-text-plain',
    version: '1.0.0',
    title: 'Extract UTF-8 text (plain-text and markdown sources)',
    taskId: 'extract-text',
    modalityId: 'document-to-text',
    engineId: 'builtin',
    engineVersion: '1.0.0',
    inputs: [{ id: 'document', modality: 'text', role: 'source', mimeTypes: ['text/plain', 'text/markdown', 'text/html'], required: true, multiple: true }],
    outputs: getTask('extract-text')!.outputs,
    modes: ['batch'],
    requirements: ANY_PLATFORM,
    dependencies: [],
    parameters: {
      type: 'object',
      properties: {
        stripHtml: { type: 'boolean', title: 'Strip HTML tags', default: true },
      },
      additionalProperties: false,
    },
    preprocess: [],
    postprocess: [],
    adapterId: 'builtin',
    license: 'MIT',
    qualification: verifiedBuiltin('tests/integration/run-pipeline.test.ts'),
    qualityPrior: 1,
    speedPrior: 1,
    estimatedPeakMemoryBytes: 64 * 1024 * 1024,
  },
  {
    id: 'builtin-data-analysis-csv',
    version: '1.0.0',
    title: 'Deterministic CSV/TSV column statistics',
    taskId: 'data-analysis',
    modalityId: 'table-to-json',
    engineId: 'builtin',
    engineVersion: '1.0.0',
    inputs: getTask('data-analysis')!.inputs,
    outputs: getTask('data-analysis')!.outputs,
    modes: ['batch'],
    requirements: ANY_PLATFORM,
    dependencies: [],
    parameters: {
      type: 'object',
      properties: {
        delimiter: { type: 'enum', title: 'Delimiter', enum: ['auto', ',', '\t', ';'], default: 'auto' },
      },
      additionalProperties: false,
    },
    preprocess: [],
    postprocess: [],
    adapterId: 'builtin',
    license: 'MIT',
    qualification: verifiedBuiltin('tests/integration/run-pipeline.test.ts'),
    qualityPrior: 1,
    speedPrior: 1,
    estimatedPeakMemoryBytes: 128 * 1024 * 1024,
  },
];

// ---------------------------------------------------------------------------
// Native-engine recipes. Present so the catalog is honest about the intended
// surface; every one is `candidate` until a qualification record exists.
// ---------------------------------------------------------------------------

interface CandidateSpec {
  id: string;
  title: string;
  taskId: string;
  modalityId: string;
  engineId: string;
  engineVersion: string;
  license: string;
  notes: string;
  os?: SystemRequirements['os'];
  minMemoryBytes?: number | null;
  minDiskBytes?: number | null;
  parameters?: JsonSchema;
  modelVariantId?: string;
  preprocess?: string[];
}

const CANDIDATE_SPECS: CandidateSpec[] = [
  {
    id: 'ffmpeg-audio-extract', title: 'Extract 16 kHz mono WAV with FFmpeg',
    taskId: 'audio-extract', modalityId: 'video-to-audio',
    engineId: 'ffmpeg', engineVersion: '>=6.0',
    license: 'LGPL-2.1-or-later',
    notes: 'Requires an ffmpeg binary on PATH. Runnable once detected; marked candidate because no ffmpeg build has been smoke-tested in this repository yet.',
    parameters: {
      type: 'object',
      properties: {
        sampleRate: { type: 'integer', title: 'Sample rate (Hz)', default: 16000, minimum: 8000, maximum: 192000 },
        channels: { type: 'integer', title: 'Channels', default: 1, minimum: 1, maximum: 2 },
      },
      additionalProperties: false,
    },
  },
  {
    id: 'whisper-cpp-base', title: 'whisper.cpp transcription (base model)',
    taskId: 'speech-recognition', modalityId: 'audio-to-text',
    engineId: 'whisper-cpp', engineVersion: 'candidate',
    modelVariantId: 'ggml-base',
    license: 'MIT (engine); model weights under their own licence',
    notes: 'Needs whisper.cpp plus GGML weights. Not downloaded, not smoke-tested — status candidate.',
    minMemoryBytes: 2 * 1024 ** 3, minDiskBytes: 200 * 1024 ** 2,
    preprocess: ['ffmpeg-audio-extract'],
    parameters: {
      type: 'object',
      properties: {
        language: { type: 'string', title: 'Language code or "auto"', default: 'auto' },
        timestamps: { type: 'boolean', title: 'Emit timestamps', default: true },
      },
      additionalProperties: false,
    },
  },
  {
    id: 'llama-cpp-text-generation', title: 'llama.cpp text generation (GGUF)',
    taskId: 'text-generation', modalityId: 'text-to-text',
    engineId: 'llama-cpp', engineVersion: 'candidate',
    license: 'MIT (engine); model weights under their own licence',
    notes: 'Needs a llama.cpp build and a GGUF model. Not qualified.',
    minMemoryBytes: 4 * 1024 ** 3, minDiskBytes: 2 * 1024 ** 3,
    parameters: {
      type: 'object',
      properties: {
        temperature: { type: 'number', title: 'Temperature', default: 0.8, minimum: 0, maximum: 2 },
        maxTokens: { type: 'integer', title: 'Max new tokens', default: 512, minimum: 1, maximum: 131072 },
        seed: { type: 'integer', title: 'Seed', default: -1 },
      },
      additionalProperties: false,
    },
  },
  {
    id: 'llama-cpp-summarization', title: 'llama.cpp summarization (GGUF)',
    taskId: 'summarization', modalityId: 'text-to-text',
    engineId: 'llama-cpp', engineVersion: 'candidate',
    license: 'MIT (engine); model weights under their own licence',
    notes: 'Needs a llama.cpp build and a GGUF model. Not qualified.',
    minMemoryBytes: 4 * 1024 ** 3, minDiskBytes: 2 * 1024 ** 3,
  },
  {
    id: 'llama-cpp-embedding', title: 'llama.cpp text embedding (GGUF)',
    taskId: 'text-embedding', modalityId: 'text-to-embedding',
    engineId: 'llama-cpp-embedding', engineVersion: 'candidate',
    license: 'MIT (engine); model weights under their own licence',
    notes: 'Needs a llama.cpp embedding build and a GGUF embedding model. Not qualified.',
    minMemoryBytes: 2 * 1024 ** 3, minDiskBytes: 512 * 1024 ** 2,
  },
  {
    id: 'transformers-js-text-embedding', title: 'Transformers.js text embedding (ONNX)',
    taskId: 'text-embedding', modalityId: 'text-to-embedding',
    engineId: 'transformers-js', engineVersion: 'candidate',
    license: 'Apache-2.0 (runtime); model weights under their own licence',
    notes: 'MEASURED BLOCKER on musl/aarch64: onnxruntime-node fails to load (__getauxval not found). A WASM backend may work but has not been qualified here.',
    minMemoryBytes: 1024 ** 3, minDiskBytes: 256 * 1024 ** 2,
  },
  {
    id: 'sd-cpp-text-to-image', title: 'stable-diffusion.cpp text to image',
    taskId: 'text-to-image', modalityId: 'text-to-image',
    engineId: 'stable-diffusion-cpp', engineVersion: 'candidate',
    license: 'MIT (engine); model weights under their own licence',
    notes: 'Needs a stable-diffusion.cpp build and SD/SDXL weights. Not qualified.',
    minMemoryBytes: 8 * 1024 ** 3, minDiskBytes: 4 * 1024 ** 3,
    parameters: {
      type: 'object',
      properties: {
        width: { type: 'integer', title: 'Width', default: 512, minimum: 64, maximum: 4096 },
        height: { type: 'integer', title: 'Height', default: 512, minimum: 64, maximum: 4096 },
        steps: { type: 'integer', title: 'Sampling steps', default: 20, minimum: 1, maximum: 200 },
        seed: { type: 'integer', title: 'Seed', default: -1 },
      },
      additionalProperties: false,
    },
  },
  {
    id: 'sherpa-onnx-tts', title: 'sherpa-onnx text to speech',
    taskId: 'text-to-speech', modalityId: 'text-to-audio',
    engineId: 'sherpa-onnx', engineVersion: 'candidate',
    license: 'Apache-2.0 (engine); voice models under their own licence',
    notes: 'Needs sherpa-onnx plus a voice model. Not qualified.',
    minMemoryBytes: 1024 ** 3, minDiskBytes: 256 * 1024 ** 2,
  },
  {
    id: 'realesrgan-upscale', title: 'Real-ESRGAN upscale (ncnn/Vulkan)',
    taskId: 'upscale', modalityId: 'image-to-image',
    engineId: 'realesrgan-ncnn', engineVersion: 'candidate',
    license: 'BSD-3-Clause (engine); weights under their own licence',
    notes: 'Requires a Vulkan-capable GPU. Not qualified; explicitly unavailable where Vulkan is absent.',
    minMemoryBytes: 2 * 1024 ** 3, minDiskBytes: 128 * 1024 ** 2,
  },
  {
    id: 'rife-frame-interpolation', title: 'RIFE frame interpolation (ncnn/Vulkan)',
    taskId: 'frame-interpolation', modalityId: 'video-to-video',
    engineId: 'rife-ncnn', engineVersion: 'candidate',
    license: 'MIT (engine); weights under their own licence',
    notes: 'Requires a Vulkan-capable GPU. Not qualified.',
    minMemoryBytes: 4 * 1024 ** 3, minDiskBytes: 256 * 1024 ** 2,
  },
];

function expandCandidate(spec: CandidateSpec): Recipe {
  const task = getTask(spec.taskId);
  if (!task) throw new Error(`recipe ${spec.id} references unknown task ${spec.taskId}`);
  return {
    id: spec.id,
    version: '0.1.0',
    title: spec.title,
    taskId: spec.taskId,
    modalityId: spec.modalityId,
    engineId: spec.engineId,
    engineVersion: spec.engineVersion,
    ...(spec.modelVariantId ? { modelVariantId: spec.modelVariantId } : {}),
    inputs: task.inputs,
    outputs: task.outputs,
    modes: task.modes.filter((m) => m !== 'stream'),
    requirements: {
      ...ANY_PLATFORM,
      ...(spec.os ? { os: spec.os } : {}),
      minMemoryBytes: spec.minMemoryBytes ?? ANY_PLATFORM.minMemoryBytes,
      minDiskBytes: spec.minDiskBytes ?? ANY_PLATFORM.minDiskBytes,
    },
    dependencies: [],
    parameters: spec.parameters ?? NO_PARAMS,
    preprocess: spec.preprocess ?? [],
    postprocess: [],
    adapterId: spec.engineId,
    license: spec.license,
    qualification: candidateQual(spec.notes),
    // Unknown is null, never an invented number (M03).
    qualityPrior: null,
    speedPrior: null,
    estimatedPeakMemoryBytes: spec.minMemoryBytes ?? null,
  };
}

export const RECIPES: Recipe[] = [...BUILTIN, ...CANDIDATE_SPECS.map(expandCandidate)];

const BY_ID = new Map(RECIPES.map((r) => [r.id, r]));

export function getRecipe(id: string, version?: string): Recipe | null {
  const recipe = BY_ID.get(id);
  if (!recipe) return null;
  if (version && recipe.version !== version) return null;
  return recipe;
}

export function requireRecipe(id: string, version?: string): Recipe {
  const recipe = BY_ID.get(id);
  if (!recipe) {
    throw new LaimaError('E_NOT_FOUND', `no recipe "${id}" in the catalog`, {
      hint: 'Run `laima recipe list --format json` to see the available recipe ids.',
    });
  }
  if (version && recipe.version !== version) {
    // M05: a pinned mismatch FAILS; it never silently resolves to another version.
    throw new LaimaError('E_INCOMPATIBLE', `recipe "${id}" is pinned to version ${version} but the catalog has ${recipe.version}`, {
      hint: 'Update the pin deliberately with `laima step update --recipe-version`. laima never silently changes a pinned model.',
      details: { pinned: version, available: recipe.version },
    });
  }
  return recipe;
}

export function listRecipes(filter?: { taskId?: string; engineId?: string; status?: string }): Recipe[] {
  return RECIPES.filter((r) => {
    if (filter?.taskId && r.taskId !== filter.taskId) return false;
    if (filter?.engineId && r.engineId !== filter.engineId) return false;
    if (filter?.status && !r.qualification.some((q) => q.status === filter.status)) return false;
    return true;
  });
}

/** The single source of truth for "is this recipe allowed to claim verified". */
export function isVerified(recipe: Recipe): boolean {
  return recipe.qualification.some(
    (q) => q.status === 'verified' && q.evidence.length > 0 && q.measuredAt !== null,
  );
}
