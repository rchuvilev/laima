import type { ProjectInspect } from '../../shared/cli/results.ts';

/**
 * U01 — top tabs for open projects, with open/close and a clear active
 * indication. A tab is a POINTER to a directory; the project itself is loaded
 * from the CLI, never from the tab.
 */
export function ProjectTabs({ projects, loaded, active, onSelect, onClose, onOpen, onCreate }: {
  projects: string[];
  loaded: Record<string, ProjectInspect | undefined>;
  active: string | null;
  onSelect: (path: string) => void;
  onClose: (path: string) => void;
  onOpen: () => void;
  onCreate: () => void;
}): React.JSX.Element {
  return (
    <div className="tabs tabs-top" role="tablist" aria-label="Open projects">
      {projects.map((path) => {
        const project = loaded[path];
        const isActive = path === active;
        return (
          <div key={path} className={`tab ${isActive ? 'tab-active' : ''}`}>
            <button
              type="button"
              role="tab"
              aria-selected={isActive}
              title={path}
              onClick={() => onSelect(path)}
            >
              {project?.name ?? basename(path)}
            </button>
            <button
              type="button"
              className="tab-close"
              aria-label={`Close ${project?.name ?? basename(path)}`}
              title="Close this tab (nothing on disk is deleted)"
              onClick={() => onClose(path)}
            >
              ×
            </button>
          </div>
        );
      })}
      <button type="button" className="tab-add" onClick={onOpen} title="Open an existing project folder">
        Open…
      </button>
      <button type="button" className="tab-add" onClick={onCreate} title="Create a new project in a folder">
        New…
      </button>
    </div>
  );
}

function basename(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? path;
}
