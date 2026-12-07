import { Badge } from '../../shared/components/ui.tsx';
import type { ProjectInspect } from '../../shared/cli/results.ts';

/**
 * U01 — bottom tabs for the ordered steps, with add / duplicate / remove /
 * reorder / enable. Run status is shown per step and is INDEPENDENT of which
 * tab is selected: selecting a tab must never look like it changed state.
 */

const STATE_KIND: Record<string, 'ok' | 'warn' | 'error' | 'muted'> = {
  'up-to-date': 'ok',
  stale: 'warn',
  'never-run': 'muted',
  failed: 'error',
};

export function StepTabs({ project, active, onSelect, onAdd, onDuplicate, onRemove, onMove, onToggle, busy }: {
  project: ProjectInspect;
  active: string | null;
  onSelect: (stepId: string) => void;
  onAdd: () => void;
  onDuplicate: (stepId: string) => void;
  onRemove: (stepId: string) => void;
  onMove: (stepId: string, to: number) => void;
  onToggle: (stepId: string, enabled: boolean) => void;
  busy: boolean;
}): React.JSX.Element {
  return (
    <div className="tabs tabs-bottom" role="tablist" aria-label="Workflow steps">
      {project.steps.map((step, index) => {
        const isActive = step.id === active;
        return (
          <div key={step.id} className={`tab step-tab ${isActive ? 'tab-active' : ''} ${step.enabled ? '' : 'step-disabled'}`}>
            <button
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onSelect(step.id)}
              title={`${step.taskId} — ${step.status}: ${step.statusReason}`}
            >
              <span className="step-index">{index + 1}</span>
              <span className="step-name">{step.name}</span>
              <Badge kind={STATE_KIND[step.status] ?? 'muted'} title={step.statusReason}>{step.status}</Badge>
            </button>
            {isActive ? (
              <span className="step-tools">
                <button type="button" disabled={busy || index === 0} title="Move left"
                  onClick={() => onMove(step.id, index - 1)}>◀</button>
                <button type="button" disabled={busy || index === project.steps.length - 1} title="Move right"
                  onClick={() => onMove(step.id, index + 1)}>▶</button>
                <button type="button" disabled={busy} title={step.enabled ? 'Disable this step' : 'Enable this step'}
                  onClick={() => onToggle(step.id, !step.enabled)}>{step.enabled ? '⏸' : '▶️'}</button>
                <button type="button" disabled={busy} title="Duplicate this step"
                  onClick={() => onDuplicate(step.id)}>⧉</button>
                <button type="button" disabled={busy} title="Remove this step"
                  onClick={() => onRemove(step.id)}>🗑</button>
              </span>
            ) : null}
          </div>
        );
      })}
      <button type="button" className="tab-add" onClick={onAdd} disabled={busy} title="Add a step">+ Step</button>
    </div>
  );
}
