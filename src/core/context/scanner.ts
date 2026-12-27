import { readdir, lstat, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { Modality, Mode } from '../../contracts/types.ts';
import { LaimaError } from '../../contracts/errors.ts';
import { selects } from './glob.ts';
import { detectType, isControlDir, isControlFile, type DetectedType } from './detect.ts';

export interface ScannedFile {
  /** POSIX-style path relative to the scan root. Deterministic sort key. */
  relativePath: string;
  absolutePath: string;
  bytes: number;
  mimeType: string;
  modality: Modality;
  detection: DetectedType['source'];
  /** Extension claimed one type, content said another. */
  typeMismatch: boolean;
  role: string | null;
}

export interface ScanSkip {
  relativePath: string;
  reason: 'control-file' | 'control-directory' | 'excluded' | 'too-large' | 'broken-symlink'
    | 'symlink-escape' | 'not-regular-file' | 'modality-mismatch';
  detail?: string;
}

export interface ScanResult {
  root: string;
  files: ScannedFile[];
  skipped: ScanSkip[];
  totalBytes: number;
  /** Modalities actually present, for `auto` resolution. */
  modalities: Modality[];
  truncated: false;
}

export interface ScanOptions {
  recursive?: boolean;
  include?: string[];
  exclude?: string[];
  /** Per-file ceiling. A file above it is SKIPPED with a reason, never truncated (F03). */
  maxFileBytes?: number;
  /** Total ceiling. Exceeding it is an error, not a silent cut. */
  maxTotalBytes?: number;
  maxFiles?: number;
  /** When set, files whose detected modality differs are skipped with a reason. */
  modality?: Modality | 'auto';
  /** role -> glob patterns. First matching role wins, in declaration order. */
  roles?: Record<string, string[]>;
  followSymlinks?: boolean;
}

export const DEFAULT_MAX_FILE_BYTES = 512 * 1024 * 1024;
export const DEFAULT_MAX_FILES = 10_000;

const toPosix = (p: string): string => (sep === '/' ? p : p.split(sep).join('/'));

export async function scanContext(root: string, opts: ScanOptions = {}): Promise<ScanResult> {
  const rootStat = await stat(root).catch(() => null);
  if (!rootStat) {
    throw new LaimaError('E_NOT_FOUND', `input directory does not exist: ${root}`, {
      hint: 'Create it or point the step at an existing folder. An empty directory is valid; a missing one is not.',
    });
  }
  if (!rootStat.isDirectory()) {
    throw new LaimaError('E_INVALID_ARGUMENT', `input path is not a directory: ${root}`);
  }

  const include = opts.include ?? [];
  const exclude = opts.exclude ?? [];
  const maxFileBytes = opts.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const maxFiles = opts.maxFiles ?? DEFAULT_MAX_FILES;
  const recursive = opts.recursive ?? false;

  const files: ScannedFile[] = [];
  const skipped: ScanSkip[] = [];

  const walk = async (dir: string, depth: number): Promise<void> => {
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      throw new LaimaError('E_IO', `cannot read directory ${dir}: ${code ?? (err as Error).message}`, {
        hint: code === 'EACCES' ? 'Grant read permission on this folder.' : undefined,
      });
    }
    // Deterministic ordering: byte-wise sort, stable across platforms and locales.
    entries.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    for (const name of entries) {
      const abs = join(dir, name);
      const rel = toPosix(relative(root, abs));

      let info;
      try {
        info = await lstat(abs);
      } catch {
        skipped.push({ relativePath: rel, reason: 'broken-symlink' });
        continue;
      }

      if (info.isSymbolicLink()) {
        // Symlinks are NOT followed by default (ARCHITECTURE §2).
        if (!opts.followSymlinks) {
          skipped.push({ relativePath: rel, reason: 'symlink-escape', detail: 'symlinks are not followed by default' });
          continue;
        }
        const target = await stat(abs).catch(() => null);
        if (!target) { skipped.push({ relativePath: rel, reason: 'broken-symlink' }); continue; }
        info = target;
      }

      if (info.isDirectory()) {
        if (isControlDir(name)) { skipped.push({ relativePath: rel, reason: 'control-directory' }); continue; }
        if (recursive && depth < 64) await walk(abs, depth + 1);
        continue;
      }

      if (!info.isFile()) { skipped.push({ relativePath: rel, reason: 'not-regular-file' }); continue; }
      if (isControlFile(abs)) { skipped.push({ relativePath: rel, reason: 'control-file' }); continue; }
      if (!selects(rel, include, exclude)) { skipped.push({ relativePath: rel, reason: 'excluded' }); continue; }
      if (info.size > maxFileBytes) {
        skipped.push({
          relativePath: rel,
          reason: 'too-large',
          detail: `${info.size} bytes exceeds the ${maxFileBytes} byte per-file limit`,
        });
        continue;
      }

      const detected = await detectType(abs);
      // 'mixed' is the modality of a HETEROGENEOUS set, so it accepts every
      // file rather than matching a file whose own modality is "mixed" —
      // nothing detects as that, so a literal comparison selected zero files
      // and reported "no input files selected" for a task defined by taking
      // several types at once.
      if (opts.modality && opts.modality !== 'auto' && opts.modality !== 'mixed'
        && detected.modality !== opts.modality) {
        skipped.push({
          relativePath: rel,
          reason: 'modality-mismatch',
          detail: `detected ${detected.modality} (${detected.mimeType}), step expects ${opts.modality}`,
        });
        continue;
      }

      files.push({
        relativePath: rel,
        absolutePath: abs,
        bytes: info.size,
        mimeType: detected.mimeType,
        modality: detected.modality,
        detection: detected.source,
        typeMismatch: detected.mismatch,
        role: assignRole(rel, opts.roles),
      });

      if (files.length > maxFiles) {
        throw new LaimaError('E_INVALID_ARGUMENT', `input selection exceeds ${maxFiles} files`, {
          hint: 'Narrow the selection with --include/--exclude or raise the limit explicitly. laima will not silently truncate.',
        });
      }
    }
  };

  await walk(root, 0);
  files.sort((a, b) => (a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0));

  const totalBytes = files.reduce((sum, f) => sum + f.bytes, 0);
  if (opts.maxTotalBytes !== undefined && totalBytes > opts.maxTotalBytes) {
    throw new LaimaError('E_INVALID_ARGUMENT', `selected input is ${totalBytes} bytes, above the ${opts.maxTotalBytes} byte limit`, {
      hint: 'Use batch mode, narrow the selection, or choose a recipe with a larger context. Inputs are never silently truncated.',
      details: { totalBytes, limit: opts.maxTotalBytes },
    });
  }

  const modalities = [...new Set(files.map((f) => f.modality))].sort();
  return { root, files, skipped, totalBytes, modalities, truncated: false };
}

function assignRole(rel: string, roles?: Record<string, string[]>): string | null {
  if (!roles) return null;
  for (const [role, patterns] of Object.entries(roles)) {
    if (selects(rel, patterns, [])) return role;
  }
  return null;
}

/**
 * F03: validate that the chosen mode and the scan agree before anything runs.
 */
export function validateMode(result: ScanResult, mode: Mode): void {
  if (result.files.length === 0 && mode !== 'stream') {
    throw new LaimaError('E_INVALID_ARGUMENT', `no input files selected under ${result.root}`, {
      hint: 'Check --include/--exclude, --recursive and the input modality filter. See `laima context scan` for what was skipped and why.',
      details: { skipped: result.skipped.length },
    });
  }
  if (mode === 'aggregate' && result.files.length < 2) {
    throw new LaimaError('E_INVALID_ARGUMENT', 'aggregate mode needs at least two input files', {
      hint: 'Use mode "batch" for per-file processing or "context" for a single joint context.',
    });
  }
}

/** Resolves `auto` to a concrete modality, refusing an ambiguous mix. */
export function resolveModality(result: ScanResult, declared: Modality | 'auto'): Modality {
  if (declared !== 'auto') return declared;
  if (result.modalities.length === 1) return result.modalities[0]!;
  if (result.modalities.length === 0) {
    throw new LaimaError('E_INVALID_ARGUMENT', 'cannot resolve modality "auto": no files selected');
  }
  throw new LaimaError('E_INVALID_ARGUMENT', `cannot resolve modality "auto": input mixes ${result.modalities.join(', ')}`, {
    hint: 'Set an explicit modality on the step, or narrow the selection with --include so one type remains.',
    details: { modalities: result.modalities },
  });
}
