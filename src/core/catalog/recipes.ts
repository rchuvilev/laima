import type { Recipe, SystemRequirements, Qualification, JsonSchema, Dependency } from '../../contracts/types.ts';
import { runtimeVersion } from '../runtime-compat.ts';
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
  {
    id: 'bun-script-transform',
    version: '1.0.0',
    title: 'Run a Bun script you wrote (requires --allow-script)',
    taskId: 'script',
    modalityId: 'mixed-to-mixed',
    engineId: 'bun-script',
    engineVersion: runtimeVersion(),
    inputs: getTask('script')!.inputs,
    outputs: getTask('script')!.outputs,
    modes: ['batch', 'aggregate', 'context'],
    requirements: ANY_PLATFORM,
    dependencies: [],
    parameters: {
      type: 'object',
      properties: {
        script: {
          type: 'string',
          title: 'Script path, relative to the project root (e.g. scripts/transform.ts)',
        },
      },
      required: ['script'],
      additionalProperties: true,
    },
    preprocess: [],
    postprocess: [],
    adapterId: 'bun-script',
    license: 'MIT (runtime); the script is the user\'s own code under their own terms',
    // The TRANSPORT is verified — argv-only spawn, the stdin job contract, the
    // staging boundary and both halves of the trust gate. What the user's
    // script then does is their code, and no status here claims otherwise.
    qualification: [{
      status: 'verified',
      platform: 'any (Bun runtime, no native engine)',
      evidence: ['tests/integration/script-and-transport.test.ts'],
      measuredAt: '2026-12-07',
      notes: 'Verified: the job contract on stdin, output collection from staging, and refusal without --allow-script or outside the project root. The user\'s script itself is never qualified by laima.',
    }],
    qualityPrior: null,   // decided entirely by the user's script
    speedPrior: null,
    estimatedPeakMemoryBytes: null,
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
  arch?: SystemRequirements['arch'];
  minMemoryBytes?: number | null;
  minDiskBytes?: number | null;
  parameters?: JsonSchema;
  modelVariantId?: string;
  preprocess?: string[];
  dependencies?: Dependency[];
  estimatedPeakMemoryBytes?: number | null;
  /** True for recipes that call a remote service at run time (agents). */
  requiresNetworkAtRuntime?: boolean;
}

const MIB = 1024 ** 2;

/**
 * VisionPsy2 (Tether AI Research / QVAC), Apache-2.0, sub-1B on-device VLM.
 *
 * These dependency records are the only ones in the catalog with real pinned
 * revisions, because the repository metadata was actually fetched and checked:
 * Apache-2.0, ungated, and the exact file names and byte sizes below came from
 * the HF model API, not from the announcement post. The `revision` is the
 * repository commit sha at the time of verification.
 *
 * sha256 is deliberately ABSENT: the HF blob API did not return LFS oids for
 * these files, and inventing a digest would defeat the point of having one.
 * The installer must therefore treat integrity as unverified-at-source and say
 * so (M07) rather than implying a checksum it never had.
 *
 * A VLM in llama.cpp needs BOTH the LM weights and the mmproj vision
 * projector; either alone cannot run.
 */
const visionPsy2Deps = (size: '490M' | '850M', revision: string, lmMiB: number): Dependency[] => [
  {
    id: `visionpsy2-${size.toLowerCase()}-lm`,
    kind: 'weights',
    source: `https://huggingface.co/qvac/VisionPsy2-${size}-GGUF`,
    revision,
    files: [{ path: `VisionPsy2-${size}-q4_k_m-imat.gguf`, bytes: Math.round(lmMiB * MIB) }],
    license: 'Apache-2.0',
  },
  {
    id: `visionpsy2-${size.toLowerCase()}-mmproj`,
    kind: 'weights',
    source: `https://huggingface.co/qvac/VisionPsy2-${size}-GGUF`,
    revision,
    files: [{ path: `mmproj-VisionPsy2-${size}-q8.gguf`, bytes: Math.round(108.3 * MIB) }],
    license: 'Apache-2.0',
  },
];

const VLM_PARAMS: JsonSchema = {
  type: 'object',
  properties: {
    prompt: { type: 'string', title: 'Question asked about each image', default: 'Describe this image.' },
    maxTokens: { type: 'integer', title: 'Max new tokens', default: 256, minimum: 1, maximum: 4096 },
    temperature: { type: 'number', title: 'Temperature (0 = greedy, as benchmarked)', default: 0, minimum: 0, maximum: 2 },
    threads: { type: 'integer', title: 'CPU threads', default: 4, minimum: 1, maximum: 128 },
  },
  additionalProperties: false,
};

/**
 * Coding agents used as text-to-text models (U04).
 *
 * Candidate on purpose, and it is not a formality: running one costs the user
 * real money under their own account and sends project content to a remote
 * provider. A version probe is free and is what `engine detect` reports;
 * inference has never been run from this repository, so there is no evidence
 * entry and therefore no `verified` status.
 */
const AGENT_PARAMS: JsonSchema = {
  type: 'object',
  properties: {
    model: { type: 'string', title: 'Model override (blank = the agent\'s own default)', default: '' },
    instructions: { type: 'string', title: 'Fallback instructions when the step has none', default: '' },
  },
  additionalProperties: false,
};

/**
 * Irodori-TTS v5 weights, as fetched by irodori-cpu's own `pull`.
 *
 * Unlike every other dependency record in this catalog, these carry a real
 * sha256. irodori-cpu pins repository + revision + byte size + SHA-256 in
 * tools/models.cpp and REFUSES a file whose digest differs; each value below
 * was checked against the HF `paths-info` API at that exact revision, where
 * the LFS oid and size matched byte for byte. The `revision` is also the
 * repository's head sha at the time of verification.
 *
 * Both repositories are MIT and ungated (`gated: false`), verified via the
 * HF model API rather than read off the model card.
 */
const irodoriDeps = (
  id: string,
  repository: string,
  revision: string,
  file: string,
  bytes: number,
  sha256: string,
): Dependency[] => [
  {
    id,
    kind: 'weights',
    source: `https://huggingface.co/${repository}`,
    revision,
    files: [{ path: file, bytes, sha256 }],
    license: 'MIT',
  },
];

/**
 * Shared parameters. `precision` deliberately omits bf16/int8: irodori-cpu
 * gates those on AVX512_BF16 / AVX512_VNNI in src/kernels/dispatch.cpp and
 * throws on a CPU that lacks them, so offering them as a plain choice would
 * hand the user a flag that dies at runtime on most machines. f32 is also the
 * precision closest to the reference implementation.
 */
const IRODORI_PARAMS: JsonSchema = {
  type: 'object',
  properties: {
    voice: { type: 'string', title: 'Path to a .voice.gguf, or "none" to let the model choose', default: 'none' },
    instructions: { type: 'string', title: 'How to speak it (free text, Japanese)', default: '' },
    speed: { type: 'number', title: 'Speaking rate', default: 1, minimum: 0.5, maximum: 2 },
    seed: { type: 'integer', title: 'Seed', default: -1 },
    threads: { type: 'integer', title: 'CPU threads', default: 4, minimum: 1, maximum: 128 },
  },
  additionalProperties: false,
};

const AGENT_TASKS: { taskId: string; modalityId: string; verb: string }[] = [
  { taskId: 'summarization', modalityId: 'text-to-text', verb: 'Summarize' },
  { taskId: 'text-generation', modalityId: 'text-to-text', verb: 'Generate text' },
  { taskId: 'translation', modalityId: 'text-to-text', verb: 'Translate' },
];

const AGENT_ENGINES: { engineId: string; title: string; license: string; binary: string }[] = [
  {
    engineId: 'claude-code', title: 'Claude Code',
    license: 'Proprietary (Anthropic); the user\'s own account',
    binary: 'claude',
  },
  {
    engineId: 'codex', title: 'Codex',
    license: 'Apache-2.0 (CLI); the user\'s own provider account',
    binary: 'codex',
  },
];

const AGENT_SPECS: CandidateSpec[] = AGENT_ENGINES.flatMap((engine) =>
  AGENT_TASKS.map((task): CandidateSpec => ({
    id: `${engine.engineId}-${task.taskId}`,
    title: `${task.verb} with ${engine.title}`,
    taskId: task.taskId,
    modalityId: task.modalityId,
    engineId: engine.engineId,
    engineVersion: 'detected at runtime',
    license: engine.license,
    notes: `Needs the "${engine.binary}" CLI on PATH and an authenticated account. Sends the step's input text to ${engine.title}'s provider and can cost money, so it stays candidate: no inference has been run from this repository, only a version probe.`,
    parameters: AGENT_PARAMS,
    requiresNetworkAtRuntime: true,
  })),
);

const CANDIDATE_SPECS: CandidateSpec[] = [
  ...AGENT_SPECS,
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
    notes: 'onnxruntime-NODE is indeed unusable on musl (__getauxval not found), but the WASM/web build RUNS here: measured end to end with multilingual-e5-small (384 dims, L2-normalised). Requires the vendored runtime under ~/.laima/vendor.',
    minMemoryBytes: 1024 ** 3, minDiskBytes: 256 * 1024 ** 2,
    modelVariantId: 'multilingual-e5-small',
  },
  {
    id: 'transformers-js-asr', title: 'Speech recognition (Whisper, ONNX)',
    taskId: 'speech-recognition', modalityId: 'audio-to-text',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'whisper-base',
    license: 'Apache-2.0 (runtime and weights)',
    notes: 'Replaces whisper-cpp, whose binary is absent and which upstream does not build for musl/aarch64. MEASURED here: espeak-synthesised speech transcribed verbatim with timestamps in 153 s; a TTS->ASR round trip returned the input sentence exactly.',
    minMemoryBytes: 1024 ** 3, minDiskBytes: 128 * MIB,
  },
  {
    id: 'transformers-js-captioning', title: 'Image captioning (ViT-GPT2, ONNX)',
    taskId: 'image-captioning', modalityId: 'image-to-text',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'vit-gpt2-image-captioning',
    license: 'Apache-2.0 (runtime); weights MIT',
    notes: 'Replaces the VisionPsy2/llama-cpp-mtmd recipes, which have no runnable binary here. Images are decoded AND resized by ffmpeg so no native image codec (sharp) is required. MEASURED: 149 s per image.',
    minMemoryBytes: 1024 ** 3, minDiskBytes: 300 * MIB,
  },
  {
    id: 'transformers-js-detection', title: 'Object detection (DETR-ResNet-50, ONNX)',
    taskId: 'object-detection', modalityId: 'image-to-annotation',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'detr-resnet-50',
    license: 'Apache-2.0 (runtime and weights)',
    notes: 'image-to-annotation had NO recipe at all before this. Boxes are rescaled back to the original image geometry. MEASURED: 61 s, correct localisation of a synthetic target at 0.844 confidence.',
    minMemoryBytes: 1024 ** 3, minDiskBytes: 64 * MIB,
  },
  {
    id: 'transformers-js-video-transcription', title: 'Video transcription (Whisper, ONNX)',
    taskId: 'video-transcription', modalityId: 'video-to-text',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'whisper-base',
    license: 'Apache-2.0 (runtime and weights)',
    notes: 'video-to-text had NO recipe although both halves existed: ffmpeg opens the container, whisper reads the track. MEASURED: 229 s for a 4 s clip, transcript identical to the audio-only path.',
    minMemoryBytes: 1024 ** 3, minDiskBytes: 128 * MIB,
  },
  {
    id: 'transformers-js-image-classification', title: 'Image classification (ViT, ImageNet-1k)',
    taskId: 'image-classification', modalityId: 'image-to-json',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'vit-base-patch16-224',
    license: 'Apache-2.0 (runtime and weights)',
    notes: 'image-to-json had no recipe. Fixed 1000-class vocabulary; for arbitrary labels use the zero-shot recipe instead. MEASURED: 75 s.',
    minMemoryBytes: 1024 ** 3, minDiskBytes: 128 * MIB,
    parameters: {
      type: 'object',
      properties: { topK: { type: 'integer', title: 'Labels to return', default: 5, minimum: 1, maximum: 100 } },
      additionalProperties: false,
    },
  },
  {
    id: 'transformers-js-zero-shot-image', title: 'Zero-shot image classification (CLIP) — labels from the prompt',
    taskId: 'image-classification', modalityId: 'image-to-json',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'clip-vit-base-patch32',
    license: 'Apache-2.0 (runtime); weights MIT',
    notes: 'THE PROMPT SUPPLIES THE LABELS, comma separated — the image analogue of the semantic text query, and what makes "image + prompt" more than a fixed class list. MEASURED: 0.987 for the correct label vs 0.003-0.005 for three distractors, a 200x separation.',
    minMemoryBytes: 1024 ** 3, minDiskBytes: 192 * MIB,
  },
  {
    id: 'transformers-js-image-embedding', title: 'Image embedding (CLIP vision tower)',
    taskId: 'image-embedding', modalityId: 'image-to-embedding',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'clip-vit-base-patch32',
    license: 'Apache-2.0 (runtime); weights MIT',
    notes: 'image-to-embedding had no recipe. Shares the CLIP weights with the zero-shot recipe, so enabling both costs one download.',
    minMemoryBytes: 1024 ** 3, minDiskBytes: 192 * MIB,
  },
  {
    id: 'transformers-js-text-generation', title: 'Instruction text generation (LaMini-Flan-T5-248M)',
    taskId: 'text-generation', modalityId: 'text-to-text',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'LaMini-Flan-T5-248M',
    license: 'Apache-2.0 (runtime); weights CC-BY-NC 4.0',
    notes: 'The first recipe here that TRANSFORMS text by prompt rather than retrieving over it. llama-cpp has no binary and claude-code/codex are network services, so this is the only local option. MEASURED: "Summarise in one sentence." over four sentences returned a correct one-sentence summary in 200 s. It is a 248M seq2seq model — expect literal, short answers, not a chat assistant.',
    minMemoryBytes: 2 * 1024 ** 3, minDiskBytes: 256 * MIB,
    parameters: {
      type: 'object',
      properties: { maxNewTokens: { type: 'integer', title: 'Maximum tokens to generate', default: 128, minimum: 1, maximum: 1024 } },
      additionalProperties: false,
    },
  },
  {
    id: 'transformers-js-code-generation', title: 'Code generation (LaMini-Flan-T5, prompt-driven)',
    taskId: 'code-generation', modalityId: 'text-to-code',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'LaMini-Flan-T5-248M',
    license: 'Apache-2.0 (runtime); weights CC-BY-NC 4.0',
    notes: 'text-to-code had NO recipe. Shares the LaMini weights with text-generation, so it costs no extra download. HONEST LIMIT: a 248M general instruction model is weak at code — it is wired up because the pair should be reachable, not because it writes good programs.',
    minMemoryBytes: 2 * 1024 ** 3, minDiskBytes: 256 * MIB,
  },
  {
    id: 'transformers-js-code-analysis', title: 'Code explanation (LaMini-Flan-T5, prompt-driven)',
    taskId: 'code-analysis', modalityId: 'code-to-text',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'LaMini-Flan-T5-248M',
    license: 'Apache-2.0 (runtime); weights CC-BY-NC 4.0',
    notes: 'code-to-text had NO recipe. Same weights as text-generation. Explaining code suits a small instruction model better than writing it.',
    minMemoryBytes: 2 * 1024 ** 3, minDiskBytes: 256 * MIB,
  },
  {
    id: 'transformers-js-structured-extraction', title: 'Field extraction from documents (prompt-driven)',
    taskId: 'extract-fields', modalityId: 'document-to-json',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'LaMini-Flan-T5-248M',
    license: 'Apache-2.0 (runtime); weights CC-BY-NC 4.0',
    notes: 'document-to-json had NO recipe. The prompt names the fields to pull out; the answer is wrapped as JSON with the raw model text preserved, so a failed extraction is visible rather than silently becoming an empty object.',
    minMemoryBytes: 2 * 1024 ** 3, minDiskBytes: 256 * MIB,
  },
  {
    id: 'transformers-js-multimodal-qa', title: 'Question answering over mixed inputs (prompt-driven)',
    taskId: 'multimodal-qa', modalityId: 'mixed-to-text',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'LaMini-Flan-T5-248M',
    license: 'Apache-2.0 (runtime); weights CC-BY-NC 4.0',
    notes: 'mixed-to-text had NO recipe. Images are captioned and audio transcribed first, then the prompt is answered over the combined text — composition of recipes that already work, rather than a single multimodal model.',
    minMemoryBytes: 2 * 1024 ** 3, minDiskBytes: 512 * MIB,
  },
  {
    id: 'claude-code-code-generation', title: 'Claude Code: writing code from a requirement',
    taskId: 'code-generation', modalityId: 'text-to-code',
    engineId: 'claude-code', engineVersion: 'candidate',
    license: 'Proprietary service; your own account and billing',
    notes: 'Runs claude as a transformer with its file/shell/network tools disabled. Guided by skills/text-to-code/SKILL.md. COSTS MONEY and sends content to the provider, so it stays a candidate behind --allow-candidate. Use it where judgement beats throughput; the local recipe is free and offline.',
    minMemoryBytes: 512 * MIB, minDiskBytes: 16 * MIB,
  },
  {
    id: 'claude-code-code-analysis', title: 'Claude Code: explaining or reviewing code',
    taskId: 'code-analysis', modalityId: 'code-to-text',
    engineId: 'claude-code', engineVersion: 'candidate',
    license: 'Proprietary service; your own account and billing',
    notes: 'Runs claude as a transformer with its file/shell/network tools disabled. Guided by skills/code-to-text/SKILL.md. COSTS MONEY and sends content to the provider, so it stays a candidate behind --allow-candidate. Use it where judgement beats throughput; the local recipe is free and offline.',
    minMemoryBytes: 512 * MIB, minDiskBytes: 16 * MIB,
  },
  {
    id: 'claude-code-extract-fields', title: 'Claude Code: pulling named fields out of a document as JSON',
    taskId: 'extract-fields', modalityId: 'document-to-json',
    engineId: 'claude-code', engineVersion: 'candidate',
    license: 'Proprietary service; your own account and billing',
    notes: 'Runs claude as a transformer with its file/shell/network tools disabled. Guided by skills/document-to-json/SKILL.md. COSTS MONEY and sends content to the provider, so it stays a candidate behind --allow-candidate. Use it where judgement beats throughput; the local recipe is free and offline.',
    minMemoryBytes: 512 * MIB, minDiskBytes: 16 * MIB,
  },
  {
    id: 'claude-code-multimodal-qa', title: 'Claude Code: answering across captions, transcripts and text at once',
    taskId: 'multimodal-qa', modalityId: 'mixed-to-text',
    engineId: 'claude-code', engineVersion: 'candidate',
    license: 'Proprietary service; your own account and billing',
    notes: 'Runs claude as a transformer with its file/shell/network tools disabled. Guided by skills/mixed-to-text/SKILL.md. COSTS MONEY and sends content to the provider, so it stays a candidate behind --allow-candidate. Use it where judgement beats throughput; the local recipe is free and offline.',
    minMemoryBytes: 512 * MIB, minDiskBytes: 16 * MIB,
  },
  {
    id: 'codex-code-generation', title: 'Codex: writing code from a requirement',
    taskId: 'code-generation', modalityId: 'text-to-code',
    engineId: 'codex', engineVersion: 'candidate',
    license: 'Proprietary service; your own account and billing',
    notes: 'Runs codex as a transformer with its file/shell/network tools disabled. Guided by skills/text-to-code/SKILL.md. COSTS MONEY and sends content to the provider, so it stays a candidate behind --allow-candidate. Use it where judgement beats throughput; the local recipe is free and offline.',
    minMemoryBytes: 512 * MIB, minDiskBytes: 16 * MIB,
  },
  {
    id: 'codex-code-analysis', title: 'Codex: explaining or reviewing code',
    taskId: 'code-analysis', modalityId: 'code-to-text',
    engineId: 'codex', engineVersion: 'candidate',
    license: 'Proprietary service; your own account and billing',
    notes: 'Runs codex as a transformer with its file/shell/network tools disabled. Guided by skills/code-to-text/SKILL.md. COSTS MONEY and sends content to the provider, so it stays a candidate behind --allow-candidate. Use it where judgement beats throughput; the local recipe is free and offline.',
    minMemoryBytes: 512 * MIB, minDiskBytes: 16 * MIB,
  },
  {
    id: 'codex-extract-fields', title: 'Codex: pulling named fields out of a document as JSON',
    taskId: 'extract-fields', modalityId: 'document-to-json',
    engineId: 'codex', engineVersion: 'candidate',
    license: 'Proprietary service; your own account and billing',
    notes: 'Runs codex as a transformer with its file/shell/network tools disabled. Guided by skills/document-to-json/SKILL.md. COSTS MONEY and sends content to the provider, so it stays a candidate behind --allow-candidate. Use it where judgement beats throughput; the local recipe is free and offline.',
    minMemoryBytes: 512 * MIB, minDiskBytes: 16 * MIB,
  },
  {
    id: 'codex-multimodal-qa', title: 'Codex: answering across captions, transcripts and text at once',
    taskId: 'multimodal-qa', modalityId: 'mixed-to-text',
    engineId: 'codex', engineVersion: 'candidate',
    license: 'Proprietary service; your own account and billing',
    notes: 'Runs codex as a transformer with its file/shell/network tools disabled. Guided by skills/mixed-to-text/SKILL.md. COSTS MONEY and sends content to the provider, so it stays a candidate behind --allow-candidate. Use it where judgement beats throughput; the local recipe is free and offline.',
    minMemoryBytes: 512 * MIB, minDiskBytes: 16 * MIB,
  },
  {
    /**
     * Diffusion is the one pair where the target hardware changes the answer.
     * On the phone these weights are unusable; on a desktop GPU they are
     * ordinary. The recipe therefore ships with the requirement stated
     * rather than being omitted or silently recommended.
     */
    id: 'transformers-js-text-to-image', title: 'Text to image (tiny Stable Diffusion, ONNX)',
    taskId: 'text-to-image', modalityId: 'text-to-image',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'tiny-sd-onnx',
    license: 'Apache-2.0 (runtime); weights CreativeML Open RAIL-M',
    notes: 'NEEDS WEBGPU IN PRACTICE. Diffusion runs the UNet 20-50 times, and that UNet is 647 MB against the 21 MB of the upscaler that already takes 730 s per image on CPU/WASM — so on a CLI runtime (no navigator.gpu) expect hours per 512x512 image, not minutes. In a desktop or Apple Silicon browser with WebGPU it is practical. Check `laima system info` for the device that will actually be used. The GGUF alternative was considered and rejected: it needs sd.cpp, a native binary with no musl/aarch64 build, which is the dependency this engine exists to avoid.',
    minMemoryBytes: 4 * 1024 ** 3, minDiskBytes: 2 * 1024 ** 3,
    parameters: {
      type: 'object',
      properties: {
        steps: { type: 'integer', title: 'Denoising steps', default: 20, minimum: 1, maximum: 100 },
        guidance: { type: 'number', title: 'Classifier-free guidance scale', default: 7.5, minimum: 0, maximum: 20 },
        seed: { type: 'integer', title: 'Seed, for a reproducible image', default: 0, minimum: 0 },
      },
      additionalProperties: false,
    },
  },
  {
    id: 'transformers-js-music', title: 'Text to music (MusicGen small, ONNX)',
    taskId: 'text-to-music', modalityId: 'text-to-audio',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'musicgen-small',
    license: 'Apache-2.0 (runtime); weights CC-BY-NC 4.0',
    notes: 'text-to-music had NO recipe. MEASURED: 100 tokens -> 1.94 s of 32 kHz audio in 496 s on CPU/WASM, RMS 0.094 with 98.9% non-silent samples (checked, because an all-zero buffer also writes a valid WAV). Cost scales with DURATION, not prompt length: maxNewTokens is the control, ~256 tokens is about 5 s. Needs the direct MusicgenForConditionalGeneration class — the text-to-audio pipeline fails with "Missing the following inputs: input_ids".',
    minMemoryBytes: 2 * 1024 ** 3, minDiskBytes: 768 * MIB,
    parameters: {
      type: 'object',
      properties: {
        maxNewTokens: { type: 'integer', title: 'Audio tokens (~50 per second)', default: 256, minimum: 16, maximum: 1536 },
        guidance: { type: 'number', title: 'Guidance scale', default: 3, minimum: 0, maximum: 10 },
      },
      additionalProperties: false,
    },
  },
  {
    id: 'pdftotext-extract', title: 'PDF text extraction (poppler pdftotext)',
    taskId: 'extract-text', modalityId: 'document-to-text',
    engineId: 'native-text', engineVersion: '>=22',
    license: 'GPL-2.0',
    notes: '🔴 FIXES A REAL DEFECT: builtin-extract-text-plain read a PDF as a text file and wrote 6739 bytes of %PDF-1.4 header and font data while exiting 0 — document-to-text was marked verified on that. pdftotext -layout returns the actual sentence and preserves columns.',
    minMemoryBytes: 128 * MIB, minDiskBytes: 8 * MIB,
    parameters: {
      type: 'object',
      properties: { layout: { type: 'boolean', title: 'Preserve column layout', default: true } },
      additionalProperties: false,
    },
  },
  {
    id: 'tesseract-ocr', title: 'OCR (tesseract, 66 languages)',
    taskId: 'ocr', modalityId: 'image-to-text',
    engineId: 'native-text', engineVersion: '>=5',
    license: 'Apache-2.0',
    notes: 'The only other ocr recipe needs llama-cpp-mtmd, which has no binary here. MEASURED by ragana: tesseract reads Russian and English text exactly in 0.6 s; Florence-2, a vision-language model, produced garbage on Russian and errors on English at 86-92 s — ~140x slower AND wrong. A VLM describes an image; it does not read one. Use image captioning when the image has no text.',
    minMemoryBytes: 256 * MIB, minDiskBytes: 8 * MIB,
    parameters: {
      type: 'object',
      properties: { languages: { type: 'string', title: 'Tesseract language codes, e.g. rus+eng', default: 'eng' } },
      additionalProperties: false,
    },
  },
  {
    id: 'transformers-js-audio-classification', title: 'Audio classification (AST, AudioSet 527 classes)',
    taskId: 'audio-classification', modalityId: 'audio-to-json',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'ast-audioset',
    license: 'Apache-2.0 (runtime); weights BSD-3-Clause',
    notes: 'audio-to-json had NO recipe. MEASURED on espeak-synthesised speech: "Speech" 0.83 with "Speech synthesizer" 0.08 second — it identified both the content and that it was synthetic. 78 s. Speaker diarization remains unimplemented: pyannote-segmentation is available in ONNX but transformers.js 4.x has no pipeline for it.',
    minMemoryBytes: 1024 ** 3, minDiskBytes: 128 * MIB,
    parameters: {
      type: 'object',
      properties: { topK: { type: 'integer', title: 'Labels to return', default: 5, minimum: 1, maximum: 100 } },
      additionalProperties: false,
    },
  },
  {
    id: 'claude-code-structured-extraction', title: 'Claude Code: structured extraction by prompt',
    taskId: 'structured-extraction', modalityId: 'text-to-json',
    engineId: 'claude-code', engineVersion: 'candidate',
    license: 'Proprietary service; your own account and billing',
    notes: 'text-to-json previously reached an agent only through chunking, which is deterministic and needs no judgement. structured-extraction is the opposite: the prompt names what to pull out of free text. Guided by skills/text-to-json/SKILL.md. COSTS MONEY.',
    minMemoryBytes: 512 * MIB, minDiskBytes: 16 * MIB,
  },
  {
    id: 'codex-structured-extraction', title: 'Codex: structured extraction by prompt',
    taskId: 'structured-extraction', modalityId: 'text-to-json',
    engineId: 'codex', engineVersion: 'candidate',
    license: 'Proprietary service; your own account and billing',
    notes: 'text-to-json previously reached an agent only through chunking, which is deterministic and needs no judgement. structured-extraction is the opposite: the prompt names what to pull out of free text. Guided by skills/text-to-json/SKILL.md. COSTS MONEY.',
    minMemoryBytes: 512 * MIB, minDiskBytes: 16 * MIB,
  },
  {
    id: 'claude-code-svg-mask', title: 'Claude Code: masks as SVG',
    taskId: 'segmentation', modalityId: 'image-to-mask',
    engineId: 'claude-code', engineVersion: 'candidate',
    license: 'Proprietary service; your own account and billing',
    notes: 'For GEOMETRIC masks — crop boxes, safe areas, tile grids, redaction regions — where the answer is computable and SegFormer is both slower and less precise. Emits SVG, so the mask stays editable and resolution-independent. Content-based segmentation stays with the local recipe; skills/image-to-mask/SKILL.md tells the agent to refuse it by name.',
    minMemoryBytes: 512 * MIB, minDiskBytes: 16 * MIB,
  },
  {
    id: 'claude-code-blender-mesh', title: 'Claude Code: 3D as a Blender script',
    taskId: 'text-to-3d', modalityId: 'text-to-mesh',
    engineId: 'claude-code', engineVersion: 'candidate',
    license: 'Proprietary service; your own account and billing',
    notes: 'text-to-mesh has NO local recipe: shap-e and LGM ship only as PyTorch checkpoints. Parametric geometry — a bracket, a gear, a housing — is better as a Blender Python script than as a generative sample: exact dimensions, editable, diffable, no checkpoint. Organic shapes are refused by name rather than approximated.',
    minMemoryBytes: 512 * MIB, minDiskBytes: 16 * MIB,
  },
  {
    id: 'codex-svg-mask', title: 'Codex: masks as SVG',
    taskId: 'segmentation', modalityId: 'image-to-mask',
    engineId: 'codex', engineVersion: 'candidate',
    license: 'Proprietary service; your own account and billing',
    notes: 'For GEOMETRIC masks — crop boxes, safe areas, tile grids, redaction regions — where the answer is computable and SegFormer is both slower and less precise. Emits SVG, so the mask stays editable and resolution-independent. Content-based segmentation stays with the local recipe; skills/image-to-mask/SKILL.md tells the agent to refuse it by name.',
    minMemoryBytes: 512 * MIB, minDiskBytes: 16 * MIB,
  },
  {
    id: 'codex-blender-mesh', title: 'Codex: 3D as a Blender script',
    taskId: 'text-to-3d', modalityId: 'text-to-mesh',
    engineId: 'codex', engineVersion: 'candidate',
    license: 'Proprietary service; your own account and billing',
    notes: 'text-to-mesh has NO local recipe: shap-e and LGM ship only as PyTorch checkpoints. Parametric geometry — a bracket, a gear, a housing — is better as a Blender Python script than as a generative sample: exact dimensions, editable, diffable, no checkpoint. Organic shapes are refused by name rather than approximated.',
    minMemoryBytes: 512 * MIB, minDiskBytes: 16 * MIB,
  },
  {
    /**
     * The cheap rung of the motion ladder, adopted from
     * ai-mentat-local-studio. image-to-video was marked "no recipe" while
     * ffmpeg — already declared, already installed — could do this the whole
     * time. Not a missing model: a missing rung.
     */
    id: 'ffmpeg-kenburns', title: 'Ken Burns: pan and zoom a still into a clip',
    taskId: 'image-to-video', modalityId: 'image-to-video',
    engineId: 'ffmpeg', engineVersion: '>=6',
    license: 'LGPL/GPL depending on the ffmpeg build',
    notes: 'image-to-video had NO recipe. MEASURED: a 384x384 still becomes 6 s of h264 at 8 fps in under a second — no weights, no download. 🔴 NOT real motion: the camera moves, the scene does not. Generated motion needs AnimateDiff/Wan/LTX, which are the upper rungs of the ladder and are not installed; LTX alone is 27.5 GB.',
    minMemoryBytes: 256 * MIB, minDiskBytes: 16 * MIB,
    parameters: {
      type: 'object',
      properties: {
        seconds: { type: 'number', title: 'Clip length', default: 6, minimum: 1, maximum: 60 },
        fps: { type: 'integer', title: 'Frames per second', default: 8, minimum: 1, maximum: 60 },
        size: { type: 'integer', title: 'Output edge in pixels', default: 512, minimum: 64, maximum: 2048 },
        direction: { type: 'string', title: 'Zoom direction', default: 'in', enum: ['in', 'out'] },
      },
      additionalProperties: false,
    },
  },
  {
    id: 'builtin-forecast-timeseries', title: 'Trend forecast and anomaly detection',
    taskId: 'forecasting', modalityId: 'timeseries-to-json',
    engineId: 'builtin', engineVersion: '1.0.0',
    license: 'MIT',
    notes: 'timeseries-to-json had NO recipe. Least-squares trend plus residual z-score: explainable, runs in milliseconds, and reads either a bare column of numbers or the last numeric column of a CSV. A model would have to beat this baseline to be worth its minutes.',
    minMemoryBytes: 128 * MIB, minDiskBytes: 8 * MIB,
    parameters: {
      type: 'object',
      properties: {
        horizon: { type: 'integer', title: 'Points to forecast', default: 5, minimum: 1, maximum: 1000 },
        anomalyZ: { type: 'number', title: 'Z-score threshold for an anomaly', default: 2.5, minimum: 0.1, maximum: 10 },
      },
      additionalProperties: false,
    },
  },
  {
    id: 'ffmpeg-audio-denoise', title: 'Audio denoise (ffmpeg afftdn)',
    taskId: 'speech-denoise', modalityId: 'audio-to-audio',
    engineId: 'ffmpeg', engineVersion: '>=6',
    license: 'LGPL/GPL depending on the ffmpeg build',
    notes: 'audio-to-audio had NO recipe. afftdn is a real spectral denoiser plus a speech band-pass — no model, no download, and it runs at file speed rather than in minutes.',
    minMemoryBytes: 256 * MIB, minDiskBytes: 16 * MIB,
  },
  {
    id: 'transformers-js-segmentation', title: 'Semantic segmentation (SegFormer, ADE20k)',
    taskId: 'segmentation', modalityId: 'image-to-mask',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'segformer-b0-ade',
    license: 'Apache-2.0 (runtime); weights NVIDIA Source Code License',
    notes: 'image-to-mask had NO recipe. Writes one PNG mask per class plus a summary. MEASURED on a synthetic scene: building 22k px, sky 152k px, grass 78k px — matching what was drawn. 215 s, and only 4.4 MB of weights.',
    minMemoryBytes: 1024 ** 3, minDiskBytes: 32 * MIB,
  },
  {
    id: 'transformers-js-depth', title: 'Depth estimation (Depth Anything, small)',
    taskId: 'depth-estimation', modalityId: 'image-to-image',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'depth-anything-small',
    license: 'Apache-2.0 (runtime and weights)',
    notes: 'The depth-estimation task had no runnable recipe. Emits a single-channel grayscale PNG. MEASURED: 518x518 in 183 s.',
    minMemoryBytes: 1024 ** 3, minDiskBytes: 64 * MIB,
  },
  {
    id: 'transformers-js-upscale', title: 'Image super-resolution (Swin2SR x2, ONNX)',
    taskId: 'upscale', modalityId: 'image-to-image',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'swin2SR-classical-sr-x2-64',
    license: 'Apache-2.0 (runtime); weights Apache-2.0',
    notes: 'Replaces realesrgan-ncnn, which has no binary here. MEASURED: 128x128 -> 256x256 in 730 s on CPU/WASM — Swin2SR is attention-based and this is SLOW; maxInputEdge caps the input so a large image does not exhaust WASM memory instead of finishing.',
    minMemoryBytes: 2 * 1024 ** 3, minDiskBytes: 64 * MIB,
    parameters: {
      type: 'object',
      properties: {
        maxInputEdge: { type: 'integer', title: 'Longest input edge before downscaling', default: 256, minimum: 32, maximum: 1024 },
      },
      additionalProperties: false,
    },
  },
  {
    id: 'transformers-js-tts', title: 'Text to speech (MMS-TTS, ONNX)',
    taskId: 'text-to-speech', modalityId: 'text-to-audio',
    engineId: 'transformers-js', engineVersion: 'candidate',
    modelVariantId: 'mms-tts-eng',
    license: 'Apache-2.0 (runtime); weights CC-BY-NC 4.0',
    notes: 'Replaces sherpa-onnx and irodori-cpu, neither of which has a binary here (irodori is also Japanese-only). English only. MEASURED: 4.03 s of 16 kHz PCM in 164 s, and the output transcribes back to the exact input sentence.',
    minMemoryBytes: 1024 ** 3, minDiskBytes: 64 * MIB,
  },
  {
    /**
     * The prompt as an executable REQUEST rather than a converter parameter.
     *
     * Ranking by embedding similarity answers "which of these documents is
     * about X" without a generative model. That is a deliberate choice, not a
     * shortfall: the only locally runnable generative model (Florence-2-base,
     * 265 MB) was measured at 78-115 s per image and hallucinated a caption
     * for an image containing nothing but text. Retrieval does not invent.
     */
    id: 'transformers-js-semantic-query', title: 'Answer a prompt against the corpus (embeddings)',
    taskId: 'question-answering', modalityId: 'text-to-text',
    engineId: 'transformers-js', engineVersion: 'candidate',
    license: 'Apache-2.0 (runtime); model weights under their own licence',
    notes: 'Executes the --prompt as a semantic query over inputs AND --context files, writing answer.json + answer.md. No text is generated, so nothing is fabricated.',
    minMemoryBytes: 1024 ** 3, minDiskBytes: 256 * 1024 ** 2,
    modelVariantId: 'multilingual-e5-small',
    parameters: {
      type: 'object',
      properties: {
        topK: { type: 'integer', title: 'How many results to return', default: 10, minimum: 1, maximum: 1000 },
        minScore: { type: 'number', title: 'Minimum cosine score', default: 0, minimum: -1, maximum: 1 },
      },
      additionalProperties: false,
    },
  },
  {
    id: 'visionpsy2-490m-captioning', title: 'VisionPsy2-490M image captioning (llama.cpp GGUF)',
    taskId: 'image-captioning', modalityId: 'image-to-text',
    engineId: 'llama-cpp-mtmd', engineVersion: '>=b4500',
    modelVariantId: 'VisionPsy2-490M-q4_k_m-imat',
    license: 'Apache-2.0 (both engine and weights)',
    notes: 'Weights verified Apache-2.0 and ungated on HuggingFace, with pinned revision and file sizes (~341 MiB: 233 MiB LM + 108 MiB mmproj). NOT qualified: llama-mtmd-cli is absent here and upstream ships no musl/aarch64 build, so no inference has been run.',
    minMemoryBytes: 1024 ** 3, minDiskBytes: 512 * MIB,
    estimatedPeakMemoryBytes: Math.round(0.8 * 1024 ** 3),
    parameters: VLM_PARAMS,
    dependencies: visionPsy2Deps('490M', 'd0297c2326354ebd044c1c6e0339bd5efedd7f56', 233.0),
  },
  {
    id: 'visionpsy2-850m-captioning', title: 'VisionPsy2-850M image captioning (llama.cpp GGUF)',
    taskId: 'image-captioning', modalityId: 'image-to-text',
    engineId: 'llama-cpp-mtmd', engineVersion: '>=b4500',
    modelVariantId: 'VisionPsy2-850M-q4_k_m-imat',
    license: 'Apache-2.0 (both engine and weights)',
    notes: 'Quality-focused sibling of the 490M (~550 MiB total). Same verification status: licence and files confirmed, inference NOT run here.',
    minMemoryBytes: Math.round(1.5 * 1024 ** 3), minDiskBytes: 768 * MIB,
    estimatedPeakMemoryBytes: Math.round(1.2 * 1024 ** 3),
    parameters: VLM_PARAMS,
    dependencies: visionPsy2Deps('850M', '3a168bfe746bed171d34199423356138ca6a761c', 442.3),
  },
  {
    id: 'visionpsy2-490m-vqa', title: 'VisionPsy2-490M visual question answering (llama.cpp GGUF)',
    taskId: 'visual-question-answering', modalityId: 'image-to-text',
    engineId: 'llama-cpp-mtmd', engineVersion: '>=b4500',
    modelVariantId: 'VisionPsy2-490M-q4_k_m-imat',
    license: 'Apache-2.0 (both engine and weights)',
    notes: 'Same weights as the captioning recipe; differs only in taking an explicit query port. NOT qualified here.',
    minMemoryBytes: 1024 ** 3, minDiskBytes: 512 * MIB,
    estimatedPeakMemoryBytes: Math.round(0.8 * 1024 ** 3),
    parameters: VLM_PARAMS,
    dependencies: visionPsy2Deps('490M', 'd0297c2326354ebd044c1c6e0339bd5efedd7f56', 233.0),
  },
  {
    id: 'visionpsy2-850m-document-ocr', title: 'VisionPsy2-850M document/chart reading (llama.cpp GGUF)',
    taskId: 'ocr', modalityId: 'image-to-text',
    engineId: 'llama-cpp-mtmd', engineVersion: '>=b4500',
    modelVariantId: 'VisionPsy2-850M-q4_k_m-imat',
    license: 'Apache-2.0 (both engine and weights)',
    notes: 'Vendor reports 95.6 DocVQA / 81.2 ChartQA. Those are the VENDOR\'s numbers, measured in-house, not reproduced here — which is why this stays candidate and contributes no quality prior to ranking.',
    minMemoryBytes: Math.round(1.5 * 1024 ** 3), minDiskBytes: 768 * MIB,
    estimatedPeakMemoryBytes: Math.round(1.2 * 1024 ** 3),
    parameters: VLM_PARAMS,
    dependencies: visionPsy2Deps('850M', '3a168bfe746bed171d34199423356138ca6a761c', 442.3),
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
    /**
     * The fast default. 4 denoising steps; no voice-caption support.
     *
     * x64-only, and that is a MEASUREMENT, not caution. Releases ship
     * linux-x64 alone, and while the source does build on aarch64 (done here:
     * cmake configure + build exit 0, `--version` prints 0.1.7, kernels-check
     * passes), src/kernels/dispatch.cpp has no SIMD path off x86_64 and says
     * so itself: "no kernels for this ISA yet, so the plain kernels run, far
     * slower". attention-bench on this aarch64 device measured 2.0 GFLOP/s.
     * Claiming arm64 would promise a build the user does not have, at a speed
     * nobody has qualified.
     */
    id: 'irodori-cpu-tts-mf', title: 'Irodori-TTS v5-Small-MF speech synthesis (Japanese, CPU)',
    taskId: 'text-to-speech', modalityId: 'text-to-audio',
    engineId: 'irodori-cpu', engineVersion: '>=0.1.7',
    license: 'Apache-2.0 (engine); MIT (weights)',
    notes:
      'Japanese only, and one request yields at most 60 s of audio (no streaming, no continuation). '
      + 'Needs an irodori-cpu binary: official releases are linux-x64, so arm64 users must build from source. '
      + 'Upstream reports RTFx 2.86 at f32 on 4 vCPU EPYC, but laima has measured nothing here, so no prior is set. '
      + 'Ethics: the model card forbids imitating a person\'s voice without their consent.',
    os: ['linux'], arch: ['x64'],
    minMemoryBytes: 2 * 1024 ** 3, minDiskBytes: 2 * 1024 ** 3,
    estimatedPeakMemoryBytes: null,
    parameters: IRODORI_PARAMS,
    dependencies: irodoriDeps(
      'irodori-tts-v5-mf-q8-0',
      'sakasegawa/Irodori-TTS-v5-Small-MF-GGUF',
      '6b7f6db8ff613a2c176af66abca74abef3164246',
      'Irodori-TTS-1.3B-MF-v5-Q8_0.gguf',
      1_647_491_296,
      '4f490910588f6ca63165a397c822f7435d438830bbcbb68b36682c96b163d507',
    ),
  },
  {
    /**
     * The flexible one: 40 steps with guidance, and the only variant that
     * accepts a voice caption ("a calm, low male voice"). Slower by design.
     */
    id: 'irodori-cpu-tts-v5', title: 'Irodori-TTS v5-Small speech synthesis with voice captions (Japanese, CPU)',
    taskId: 'text-to-speech', modalityId: 'text-to-audio',
    engineId: 'irodori-cpu', engineVersion: '>=0.1.7',
    license: 'Apache-2.0 (engine); MIT (weights)',
    notes:
      'Japanese only, 60 s per request, linux-x64 binary required — the same limits as irodori-cpu-tts-mf. '
      + 'Differs in using 40 steps with guidance, which upstream measures roughly 7x slower than the MF '
      + 'variant (RTFx 0.397 vs 2.86 at f32). Use it when a voice has to be described in words rather than cloned '
      + 'from a recording; --voice-caption works only on this variant.',
    os: ['linux'], arch: ['x64'],
    minMemoryBytes: 2 * 1024 ** 3, minDiskBytes: 2 * 1024 ** 3,
    estimatedPeakMemoryBytes: null,
    parameters: {
      type: 'object',
      properties: {
        ...IRODORI_PARAMS.properties,
        voiceCaption: { type: 'string', title: 'Describe the voice in words (Japanese)', default: '' },
        steps: { type: 'integer', title: 'Denoising steps', default: 40, minimum: 1, maximum: 200 },
      },
      additionalProperties: false,
    },
    dependencies: irodoriDeps(
      'irodori-tts-v5-q8-0',
      'sakasegawa/Irodori-TTS-v5-Small-GGUF',
      '2ee8d8a2446038ea34ef09d55f5c0ad51251af33',
      'Irodori-TTS-1.3B-v5-Q8_0.gguf',
      1_658_369_632,
      'b7e32a22df96c0de6c720b8f1fefcb44e4f4f2660e8e55d1ca310e703ac6cda7',
    ),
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
      ...(spec.arch ? { arch: spec.arch } : {}),
      minMemoryBytes: spec.minMemoryBytes ?? ANY_PLATFORM.minMemoryBytes,
      minDiskBytes: spec.minDiskBytes ?? ANY_PLATFORM.minDiskBytes,
      requiresNetworkAtRuntime: spec.requiresNetworkAtRuntime ?? ANY_PLATFORM.requiresNetworkAtRuntime,
    },
    dependencies: spec.dependencies ?? [],
    parameters: spec.parameters ?? NO_PARAMS,
    preprocess: spec.preprocess ?? [],
    postprocess: [],
    adapterId: spec.engineId,
    license: spec.license,
    qualification: candidateQual(spec.notes),
    // Unknown is null, never an invented number (M03). A vendor's published
    // benchmark is NOT a measurement by laima, so it does not become a prior:
    // it would otherwise rank an unrun recipe above a verified one.
    qualityPrior: null,
    speedPrior: null,
    estimatedPeakMemoryBytes: spec.estimatedPeakMemoryBytes ?? spec.minMemoryBytes ?? null,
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
