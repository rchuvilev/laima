/**
 * Browser storage holds PRESENTATION state only (U10): which project tabs are
 * open, which ids were last active, splitter widths, theme.
 *
 * It never holds project configuration, run state, catalog data, credentials
 * or model data. project.json on disk is the single authority and is reloaded
 * from the CLI on every open — a stale localStorage copy that disagreed with
 * disk is exactly the bug this rule exists to prevent.
 */

const KEY = 'laima.ui.prefs.v1';

export interface Prefs {
  /** Absolute paths of open projects — pointers, never contents. */
  openProjects: string[];
  activeProject: string | null;
  activeStep: Record<string, string>;
  columns: [number, number, number];
  theme: 'system' | 'light' | 'dark';
  showCli: boolean;
}

export const DEFAULT_PREFS: Prefs = {
  openProjects: [],
  activeProject: null,
  activeStep: {},
  columns: [1, 1, 1],
  theme: 'system',
  showCli: true,
};

export function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<Prefs>;
    return {
      ...DEFAULT_PREFS,
      ...parsed,
      // Defensive: storage is user-writable and survives version changes.
      openProjects: Array.isArray(parsed.openProjects) ? parsed.openProjects.filter((p) => typeof p === 'string') : [],
      activeStep: typeof parsed.activeStep === 'object' && parsed.activeStep !== null ? parsed.activeStep : {},
      columns: Array.isArray(parsed.columns) && parsed.columns.length === 3
        ? (parsed.columns.map((n) => (Number.isFinite(n) && n > 0.2 ? n : 1)) as [number, number, number])
        : [1, 1, 1],
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(prefs: Prefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // A full or disabled storage must never break the app: these are
    // preferences, not data.
  }
}
