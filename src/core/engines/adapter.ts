import type { Recipe, Artifact } from '../../contracts/types.ts';
import type { ScannedFile } from '../context/scanner.ts';
import type { EventEmitter } from '../run/events.ts';

/**
 * Adapter contract (ARCHITECTURE.md §5).
 *
 * An adapter maps VALIDATED parameters to a fixed argv (or to in-process work).
 * It never receives a command string, and recipe data never becomes a shell
 * command — that is the single most important security property here (S02).
 */

export interface ExecuteContext {
  recipe: Recipe;
  /** Already validated against recipe.parameters and defaulted. */
  parameters: Record<string, unknown>;
  files: ScannedFile[];
  /** Upstream artifacts when the step reads from another step. */
  upstream: Artifact[];
  /**
   * Reference files from `--context`. They inform the transformation and must
   * never be written to or treated as items to transform.
   */
  contextFiles?: ScannedFile[];
  instructions?: string;
  /** Absolute staging directory. The adapter writes ONLY here. */
  stagingDir: string;
  mode: string;
  events: EventEmitter;
  signal: AbortSignal;
  /** Project root, for resolving relative paths. */
  projectRoot: string;
  /**
   * Explicit trust grant for adapters that execute user-supplied code
   * (`--allow-script`). Off by default: a project file is untrusted data, so
   * opening one must never be enough to run code it names.
   */
  allowScript?: boolean;
}

export interface PrepareResult {
  ready: boolean;
  /** Human-readable reason when not ready — shown verbatim by CLI and UI. */
  reason?: string;
  missingDependencies?: string[];
}

export interface Adapter {
  id: string;
  /** Is the engine present and usable? Never installs anything. */
  probe(): Promise<{ available: boolean; version: string | null; reason: string | null }>;
  /** Checks that every dependency the recipe needs is already installed. */
  prepare(ctx: ExecuteContext): Promise<PrepareResult>;
  /** Does the work. Writes outputs into ctx.stagingDir. */
  execute(ctx: ExecuteContext): Promise<void>;
}

const REGISTRY = new Map<string, Adapter>();

export function registerAdapter(adapter: Adapter): void {
  REGISTRY.set(adapter.id, adapter);
}

export function getAdapter(id: string): Adapter | null {
  return REGISTRY.get(id) ?? null;
}

export function listAdapters(): string[] {
  return [...REGISTRY.keys()].sort();
}
