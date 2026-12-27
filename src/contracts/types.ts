/**
 * laima normative data contracts (ARCHITECTURE.md §3).
 *
 * These types are the shared vocabulary between core, CLI and UI.
 * The UI MUST import only from this module (serializable shapes), never from core.
 */

export const MODALITIES = [
  'text', 'code', 'document', 'image', 'audio', 'video', 'mesh', 'table',
  'json', 'timeseries', 'tensor', 'embedding', 'mask', 'annotation',
  'observation', 'action', 'event', 'mixed',
] as const;
export type Modality = (typeof MODALITIES)[number];

export const MODES = ['context', 'batch', 'aggregate', 'stream'] as const;
export type Mode = (typeof MODES)[number];

export const RUN_STATES = [
  'queued', 'running', 'succeeded', 'failed', 'cancelled', 'skipped', 'stale',
] as const;
export type RunState = (typeof RUN_STATES)[number];

export const RANKING_PROFILES = ['balanced', 'quality', 'speed', 'lightweight'] as const;
export type RankingProfile = (typeof RANKING_PROFILES)[number];

/** Qualification status of a recipe on a platform. `verified` requires real evidence. */
export const QUALIFICATION_STATUS = ['candidate', 'verified', 'unavailable', 'deprecated'] as const;
export type QualificationStatus = (typeof QUALIFICATION_STATUS)[number];

// ---------------------------------------------------------------------------
// Ports
// ---------------------------------------------------------------------------

export interface Port {
  id: string;
  modality: Modality;
  mimeTypes: string[];
  required: boolean;
  multiple: boolean;
  /** Semantic role: prompt | reference | mask | query | documents | source | ... */
  role: string;
  maxBytes?: number;
}

// ---------------------------------------------------------------------------
// Project / Step
// ---------------------------------------------------------------------------

export type StepInputSource =
  | { kind: 'directory'; path: string }
  | { kind: 'step'; stepId: string; portIds?: string[] };

export type RecipeSelection =
  | { kind: 'auto'; profile: RankingProfile }
  | { kind: 'pinned'; recipeId: string; version: string };

export const COLLISION_POLICIES = ['new-run', 'fail', 'replace-confirmed'] as const;
export type CollisionPolicy = (typeof COLLISION_POLICIES)[number];

export interface StepInput {
  source: StepInputSource;
  modality: Modality | 'auto';
  mode: Mode;
  recursive: boolean;
  include: string[];
  exclude: string[];
  instructions?: string;
  /** role -> list of relative paths or glob patterns assigned to that role */
  roles?: Record<string, string[]>;
  /**
   * Extra directories that INFORM the transformation without being transformed.
   * They are read as reference material and are hashed into the fingerprint,
   * but they never appear in the input file set (C07).
   */
  context?: string[];
}

export interface StepInference {
  taskId: string;
  modalityId?: string;
  selection: RecipeSelection;
  parameters: Record<string, unknown>;
}

export interface StepOutput {
  directory: string;
  formats: string[];
  collision: CollisionPolicy;
}

export interface Step {
  id: string;
  name: string;
  enabled: boolean;
  input: StepInput;
  inference: StepInference;
  output: StepOutput;
}

export interface Project {
  schemaVersion: 1;
  id: string;
  revision: number;
  name: string;
  steps: Step[];
}

export const PROJECT_SCHEMA_VERSION = 1 as const;

// ---------------------------------------------------------------------------
// Catalog: task, engine, recipe, dependency
// ---------------------------------------------------------------------------

export interface Task {
  id: string;
  title: string;
  family: string;
  description?: string;
  inputs: Port[];
  outputs: Port[];
  modes: Mode[];
  modalityIds: string[];
}

export interface ModalityDescriptor {
  id: string;
  title: string;
  /** e.g. audio -> text */
  from: Modality[];
  to: Modality[];
}

export interface SystemRequirements {
  /** Empty array means: no constraint declared (NOT "all platforms verified"). */
  os: ('darwin' | 'linux' | 'win32')[];
  arch: ('arm64' | 'x64')[];
  backends: string[];
  /** bytes; null means unknown — unknown is never treated as zero or compatible. */
  minMemoryBytes: number | null;
  minDiskBytes: number | null;
  requiresNetworkAtRuntime: boolean;
}

export interface Qualification {
  status: QualificationStatus;
  platform: string;
  /** Free-form pointer to committed evidence (log path, test id). Empty = no evidence. */
  evidence: string[];
  /** ISO date of the measurement, or null when never measured. */
  measuredAt: string | null;
  notes?: string;
}

export interface DependencyFile {
  path: string;
  bytes?: number;
  sha256?: string;
}

export interface Dependency {
  id: string;
  kind: 'engine' | 'weights' | 'config' | 'worker';
  source: string;
  revision: string;
  files: DependencyFile[];
  license: string;
}

/** Deliberately-small JSON Schema subset (ARCHITECTURE.md §3). */
export type JsonSchemaType = 'string' | 'number' | 'integer' | 'boolean' | 'enum' | 'array' | 'object';

export interface JsonSchemaProperty {
  type: JsonSchemaType;
  title?: string;
  description?: string;
  default?: unknown;
  enum?: (string | number)[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
}

export interface JsonSchema {
  type: 'object';
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface Engine {
  id: string;
  title: string;
  kind: 'native-cli' | 'js-worker' | 'python-worker' | 'builtin';
  /** Binary name looked up on PATH for native-cli engines. */
  binary?: string;
  versionArgs?: string[];
  /** Regex (as string) extracting a version from the probe output. */
  versionPattern?: string;
  license: string;
  homepage?: string;
}

export interface Recipe {
  id: string;
  version: string;
  title: string;
  taskId: string;
  modalityId: string;
  engineId: string;
  engineVersion: string;
  modelVariantId?: string;
  inputs: Port[];
  outputs: Port[];
  modes: Mode[];
  requirements: SystemRequirements;
  dependencies: Dependency[];
  parameters: JsonSchema;
  preprocess: string[];
  postprocess: string[];
  adapterId: string;
  license: string;
  qualification: Qualification[];
  /** Quality evidence in [0,1]; null when never measured for this task. */
  qualityPrior: number | null;
  /** Rough throughput prior in [0,1]; null when unmeasured. */
  speedPrior: number | null;
  estimatedPeakMemoryBytes: number | null;
}

// ---------------------------------------------------------------------------
// Artifacts and runs
// ---------------------------------------------------------------------------

export interface Artifact {
  id: string;
  runId: string;
  portId: string;
  relativePath: string;
  modality: Modality;
  mimeType: string;
  role: string;
  bytes: number;
  sha256: string;
  parents: string[];
}

export interface StructuredError {
  code: ErrorCode;
  message: string;
  hint?: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export interface Run {
  id: string;
  projectId?: string;
  stepId?: string;
  state: RunState;
  fingerprint: string;
  recipeId: string;
  recipeVersion: string;
  engineVersion: string;
  parameters: Record<string, unknown>;
  inputs: Artifact[];
  outputs: Artifact[];
  startedAt: string;
  finishedAt?: string;
  /**
   * Wall-clock milliseconds, computed from the timestamps rather than
   * reported by the engine. Absent while a run is in flight — an unfinished
   * run has no duration, and 0 would read as "instant".
   */
  durationMs?: number;
  error?: StructuredError;
}

// ---------------------------------------------------------------------------
// System profile
// ---------------------------------------------------------------------------

export interface SystemProfile {
  schemaVersion: 1;
  generatedAt: string;
  os: string;
  arch: string;
  cpuModel: string | null;
  cpuCores: number | null;
  totalMemoryBytes: number | null;
  availableMemoryBytes: number | null;
  gpus: { name: string; vramBytes: number | null; backend: string }[];
  diskFreeBytes: number | null;
  runtimes: Record<string, string | null>;
  /** Fields that could not be measured. Unknown is explicit, never 0. */
  unknown: string[];
}

// ---------------------------------------------------------------------------
// Errors / exit codes (ARCHITECTURE.md §4)
// ---------------------------------------------------------------------------

export const EXIT = {
  SUCCESS: 0,
  INVALID_ARGUMENTS: 2,
  UNAVAILABLE: 3,
  APPROVAL_REQUIRED: 4,
  INSTALL_FAILURE: 5,
  EXECUTION_FAILURE: 6,
  CONFLICT: 7,
  IO_FAILURE: 8,
  CANCELLED: 130,
} as const;
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

export const ERROR_CODES = [
  'E_INVALID_ARGUMENT',
  'E_SCHEMA_INVALID',
  'E_NOT_FOUND',
  'E_UNAVAILABLE',
  'E_INCOMPATIBLE',
  'E_APPROVAL_REQUIRED',
  'E_INSTALL_FAILED',
  'E_EXECUTION_FAILED',
  'E_OUTPUT_MISSING',
  'E_CONFLICT',
  'E_REVISION_CONFLICT',
  'E_LOCKED',
  'E_IO',
  'E_PATH_FORBIDDEN',
  'E_CANCELLED',
  'E_UNSUPPORTED_SCHEMA_VERSION',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** Stable mapping of error codes to process exit codes. Tested in tests/contract. */
export const ERROR_EXIT_MAP: Record<ErrorCode, ExitCode> = {
  E_INVALID_ARGUMENT: EXIT.INVALID_ARGUMENTS,
  E_SCHEMA_INVALID: EXIT.INVALID_ARGUMENTS,
  E_NOT_FOUND: EXIT.UNAVAILABLE,
  E_UNAVAILABLE: EXIT.UNAVAILABLE,
  E_INCOMPATIBLE: EXIT.UNAVAILABLE,
  E_APPROVAL_REQUIRED: EXIT.APPROVAL_REQUIRED,
  E_INSTALL_FAILED: EXIT.INSTALL_FAILURE,
  E_EXECUTION_FAILED: EXIT.EXECUTION_FAILURE,
  E_OUTPUT_MISSING: EXIT.EXECUTION_FAILURE,
  E_CONFLICT: EXIT.CONFLICT,
  E_REVISION_CONFLICT: EXIT.CONFLICT,
  E_LOCKED: EXIT.CONFLICT,
  E_IO: EXIT.IO_FAILURE,
  E_PATH_FORBIDDEN: EXIT.IO_FAILURE,
  E_CANCELLED: EXIT.CANCELLED,
  E_UNSUPPORTED_SCHEMA_VERSION: EXIT.INVALID_ARGUMENTS,
};

// ---------------------------------------------------------------------------
// Event stream (ARCHITECTURE.md §4 "Transport and events")
// ---------------------------------------------------------------------------

export const EVENT_NAMES = [
  'request.accepted', 'request.result', 'request.error',
  'run.queued', 'run.started', 'run.completed', 'run.failed', 'run.cancelled',
  'step.started', 'step.completed', 'step.failed', 'step.skipped',
  'install.planned', 'install.started', 'install.progress', 'install.completed',
  'install.failed', 'install.cancelled',
  'model.resolving', 'model.loading', 'model.ready',
  'inference.started', 'inference.chunk', 'inference.progress',
  'artifact.created', 'log', 'benchmark.sample',
] as const;
export type EventName = (typeof EVENT_NAMES)[number];

export interface LaimaEvent {
  v: 1;
  requestId?: string;
  runId?: string;
  stepId?: string;
  installId?: string;
  seq: number;
  ts: string;
  event: EventName;
  data: Record<string, unknown>;
}

export const TERMINAL_EVENTS: readonly EventName[] = [
  'request.result', 'request.error', 'run.completed', 'run.failed', 'run.cancelled',
];

// ---------------------------------------------------------------------------
// CLI envelope (--format json)
// ---------------------------------------------------------------------------

export interface OkEnvelope<T> {
  ok: true;
  command: string;
  data: T;
  warnings?: string[];
}

export interface ErrEnvelope {
  ok: false;
  command: string;
  error: StructuredError;
}

export type Envelope<T> = OkEnvelope<T> | ErrEnvelope;
