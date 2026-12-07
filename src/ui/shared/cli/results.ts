import type { Step, Task, Recipe, Qualification, SystemProfile } from '../../../contracts/types.ts';

/**
 * The payload shapes the CLI returns in `data`. These mirror what the command
 * modules actually emit — the UI renders these and nothing else, so a field
 * that does not exist here does not exist in the GUI either.
 */

export interface ProjectInspect {
  id: string;
  name: string;
  revision: number;
  root: string;
  steps: {
    id: string;
    name: string;
    enabled: boolean;
    taskId: string;
    source: { kind: 'directory'; path: string } | { kind: 'step'; stepId: string; portIds?: string[] };
    mode: string;
    output: string;
    status: string;
    statusReason: string;
  }[];
}

export interface StepList { steps: Step[] }
export interface TaskList { tasks: Task[] }

export interface RecipeSummary {
  id: string;
  version: string;
  title: string;
  taskId: string;
  engineId: string;
  license: string;
  verified: boolean;
  qualification: Qualification[];
}
export interface RecipeList { recipes: RecipeSummary[] }
export interface RecipeInspect { recipe: Recipe }

export interface RankedRecipe {
  recipeId: string;
  version: string;
  title: string;
  engineId: string;
  score: { quality: number; speed: number; memory: number; readiness: number; total: number };
  confidence: 'measured' | 'estimated' | 'unknown';
  installed: boolean;
  verified: boolean;
  explanation: string[];
}

export interface ExcludedRecipe {
  recipeId: string;
  reason: string;
}

export interface ModelRecommend {
  taskId: string;
  profile: string;
  ranked: RankedRecipe[];
  excluded: ExcludedRecipe[];
}

export interface ScannedFileView {
  relativePath: string;
  absolutePath: string;
  bytes: number;
  mimeType: string;
  modality: string;
  detection: string;
  typeMismatch: boolean;
  role: string | null;
}

export interface ContextScan {
  root: string;
  files: ScannedFileView[];
  skipped: { relativePath: string; reason: string; detail?: string }[];
  totalBytes: number;
  modalities: string[];
  truncated: boolean;
}

export interface RunStatus {
  steps: { stepId: string; state: string; reason: string; lastRunId: string | null }[];
}

export interface ArtifactView {
  id: string;
  relativePath: string;
  bytes: number;
  sha256: string;
  mimeType: string;
  modality: string;
  portId: string;
}
export interface ArtifactList { runId: string; artifacts: ArtifactView[]; directory?: string }

export interface SystemInfo { profile: SystemProfile }

/** `run` with --dry-run returns plans; a real run returns results. */
export interface RunResult {
  steps?: { stepId: string; state?: string; skipped?: boolean; skipReason?: string; runId?: string }[];
  plans?: {
    stepId: string; taskId: string; recipeId: string; recipeVersion: string; engineId: string;
    mode: string; modality: string; inputFiles: string[]; outputDirectory: string;
    fingerprint: string; blockers: string[]; wouldDownload: string[];
    parameters: Record<string, unknown>;
  }[];
}
