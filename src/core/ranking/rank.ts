import type { Recipe, SystemProfile, RankingProfile, Mode, Modality } from '../../contracts/types.ts';
import { isVerified } from '../catalog/recipes.ts';
import type { EngineDetection } from '../system/profile.ts';

/**
 * Compatibility filtering and ranking (M02, M03).
 *
 * Two honesty rules, both tested:
 *  1. HARD CONSTRAINTS FIRST. An incompatible candidate is excluded with a
 *     reason and never appears as a scored option.
 *  2. UNKNOWN IS NOT VERIFIED. A recipe with no measured quality/speed prior
 *     gets an explicit low-confidence prior and says so. No number is invented
 *     and presented as a measurement.
 */

export const WEIGHTS: Record<RankingProfile, { q: number; s: number; m: number; r: number }> = {
  balanced:    { q: 0.45, s: 0.25, m: 0.20, r: 0.10 },
  quality:     { q: 0.65, s: 0.15, m: 0.15, r: 0.05 },
  speed:       { q: 0.20, s: 0.55, m: 0.15, r: 0.10 },
  lightweight: { q: 0.20, s: 0.20, m: 0.50, r: 0.10 },
};

export type ExclusionReason =
  | 'task-mismatch' | 'mode-unsupported' | 'modality-mismatch'
  | 'os-unsupported' | 'arch-unsupported' | 'engine-missing'
  | 'insufficient-memory' | 'insufficient-disk' | 'not-qualified';

export interface Excluded {
  recipeId: string;
  version: string;
  reason: ExclusionReason;
  detail: string;
}

export interface ScoreBreakdown {
  quality: number;
  speed: number;
  memory: number;
  readiness: number;
  total: number;
}

export interface Ranked {
  recipeId: string;
  version: string;
  title: string;
  engineId: string;
  score: ScoreBreakdown;
  /** 'measured' only when every component came from a real measurement. */
  confidence: 'measured' | 'estimated' | 'unknown';
  installed: boolean;
  verified: boolean;
  explanation: string[];
}

export interface RankRequest {
  taskId: string;
  mode?: Mode;
  modality?: Modality;
  profile: RankingProfile;
  system: SystemProfile;
  engines: EngineDetection[];
  /** Bytes of input; used for a crude memory headroom estimate. */
  inputBytes?: number;
  /** When false, candidates needing an uninstalled engine are excluded entirely. */
  allowUninstalled?: boolean;
}

export interface RankResult {
  ranked: Ranked[];
  excluded: Excluded[];
}

/** Prior used when a metric has never been measured. Deliberately mid-low. */
const UNKNOWN_PRIOR = 0.4;

export function rankRecipes(candidates: Recipe[], req: RankRequest): RankResult {
  const ranked: Ranked[] = [];
  const excluded: Excluded[] = [];
  const engineById = new Map(req.engines.map((e) => [e.engineId, e]));

  for (const recipe of candidates) {
    // ---- Hard constraints: excluded with a reason, never scored. ----------
    if (recipe.taskId !== req.taskId) {
      excluded.push(ex(recipe, 'task-mismatch', `recipe targets task "${recipe.taskId}"`));
      continue;
    }
    if (req.mode && !recipe.modes.includes(req.mode)) {
      excluded.push(ex(recipe, 'mode-unsupported', `recipe supports modes: ${recipe.modes.join(', ')}`));
      continue;
    }
    if (!recipe.requirements.os.includes(req.system.os as 'darwin')) {
      excluded.push(ex(recipe, 'os-unsupported', `requires ${recipe.requirements.os.join('/')}, this machine is ${req.system.os}`));
      continue;
    }
    if (!recipe.requirements.arch.includes(req.system.arch as 'arm64')) {
      excluded.push(ex(recipe, 'arch-unsupported', `requires ${recipe.requirements.arch.join('/')}, this machine is ${req.system.arch}`));
      continue;
    }

    const engine = engineById.get(recipe.engineId);
    const installed = engine?.available ?? false;
    if (!installed && req.allowUninstalled === false) {
      excluded.push(ex(recipe, 'engine-missing', engine?.reason ?? `engine "${recipe.engineId}" is not installed`));
      continue;
    }

    const needMem = recipe.requirements.minMemoryBytes;
    const haveMem = req.system.availableMemoryBytes ?? req.system.totalMemoryBytes;
    if (needMem !== null && haveMem !== null && haveMem < needMem) {
      excluded.push(ex(recipe, 'insufficient-memory',
        `needs ${fmtBytes(needMem)}, this machine reports ${fmtBytes(haveMem)} available`));
      continue;
    }

    const needDisk = recipe.requirements.minDiskBytes;
    if (needDisk !== null && req.system.diskFreeBytes !== null && req.system.diskFreeBytes < needDisk) {
      excluded.push(ex(recipe, 'insufficient-disk',
        `needs ${fmtBytes(needDisk)} free, this machine reports ${fmtBytes(req.system.diskFreeBytes)}`));
      continue;
    }

    // ---- Scoring ----------------------------------------------------------
    const explanation: string[] = [];
    const verified = isVerified(recipe);

    let quality = recipe.qualityPrior ?? UNKNOWN_PRIOR;
    if (recipe.qualityPrior === null) {
      explanation.push(`quality: UNKNOWN — never measured for this task; using a ${UNKNOWN_PRIOR} prior, not a measurement`);
    } else {
      explanation.push(`quality: ${recipe.qualityPrior.toFixed(2)} from the recipe's recorded evidence`);
    }

    let speed = recipe.speedPrior ?? UNKNOWN_PRIOR;
    if (recipe.speedPrior === null) {
      explanation.push(`speed: UNKNOWN — no benchmark on this machine; using a ${UNKNOWN_PRIOR} prior`);
    } else {
      explanation.push(`speed: ${recipe.speedPrior.toFixed(2)} from a recorded benchmark`);
    }

    const memory = memoryHeadroomScore(recipe, req, explanation);
    const readiness = installed ? (verified ? 1 : 0.6) : 0.1;
    explanation.push(installed
      ? `readiness: engine "${recipe.engineId}" is installed${verified ? ' and the recipe is qualified' : ' but the recipe is not qualified yet'}`
      : `readiness: engine "${recipe.engineId}" is NOT installed — ${engine?.reason ?? 'not detected'}`);

    if (!verified) {
      explanation.push('status CANDIDATE: no qualification evidence exists for this recipe, so it is not offered as a working option');
    }

    const w = WEIGHTS[req.profile];
    quality = clamp01(quality);
    speed = clamp01(speed);
    const total = w.q * quality + w.s * speed + w.m * memory + w.r * readiness;

    const confidence: Ranked['confidence'] =
      recipe.qualityPrior !== null && recipe.speedPrior !== null && verified ? 'measured'
      : recipe.qualityPrior === null && recipe.speedPrior === null ? 'unknown'
      : 'estimated';

    ranked.push({
      recipeId: recipe.id,
      version: recipe.version,
      title: recipe.title,
      engineId: recipe.engineId,
      score: { quality, speed, memory, readiness, total },
      confidence,
      installed,
      verified,
      explanation,
    });
  }

  // Verified beats candidate, then score, then stable id tie-break.
  ranked.sort((a, b) => {
    if (a.verified !== b.verified) return a.verified ? -1 : 1;
    if (b.score.total !== a.score.total) return b.score.total - a.score.total;
    return a.recipeId < b.recipeId ? -1 : a.recipeId > b.recipeId ? 1 : 0;
  });

  return { ranked, excluded };
}

function memoryHeadroomScore(recipe: Recipe, req: RankRequest, explanation: string[]): number {
  const need = recipe.estimatedPeakMemoryBytes;
  const have = req.system.availableMemoryBytes ?? req.system.totalMemoryBytes;
  if (need === null || have === null) {
    explanation.push('memory: UNKNOWN — peak memory or available memory could not be measured; using a neutral prior');
    return UNKNOWN_PRIOR;
  }
  const headroom = (have - need) / have;
  explanation.push(`memory: needs ~${fmtBytes(need)} of ${fmtBytes(have)} available (headroom ${(headroom * 100).toFixed(0)}%)`);
  return clamp01(headroom);
}

function ex(recipe: Recipe, reason: ExclusionReason, detail: string): Excluded {
  return { recipeId: recipe.id, version: recipe.version, reason, detail };
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

export function fmtBytes(bytes: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
}
