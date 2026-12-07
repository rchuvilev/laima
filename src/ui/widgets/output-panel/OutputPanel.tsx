import { useState } from 'react';
import type { Step } from '../../../contracts/types.ts';
import type { ArtifactList, ProjectInspect, RunStatus } from '../../shared/cli/results.ts';
import { Panel, Field, TextInput, Select, Badge, Empty, Spinner, formatBytes } from '../../shared/components/ui.tsx';

/**
 * U05 — the output column: where results go, what was expected, what was
 * actually produced, and a way to feed it into the next step.
 *
 * "Expected vs actual" is the point. Expected is the step's declared formats;
 * actual is the published manifest of the last successful run. Anything else
 * would be the GUI guessing.
 */

const COLLISIONS = [
  { value: 'new-run', label: 'new-run — a fresh folder per run (default)' },
  { value: 'fail', label: 'fail — refuse if anything exists' },
  { value: 'replace-confirmed', label: 'replace-confirmed — overwrite, with explicit confirmation' },
];

export function OutputPanel({ step, project, status, artifacts, loading, onPatch, onOpenFolder, onUseAsInput, onPreview }: {
  step: Step;
  project: ProjectInspect;
  status: RunStatus | null;
  artifacts: ArtifactList | null;
  loading: boolean;
  onPatch: (patch: { output?: string; collision?: string }) => void;
  onOpenFolder: () => void;
  onUseAsInput: () => void;
  onPreview: (absolutePath: string) => void;
}): React.JSX.Element {
  const [directory, setDirectory] = useState(step.output.directory);
  const stepStatus = status?.steps.find((s) => s.stepId === step.id);
  const downstreamExists = project.steps.some(
    (s) => s.source.kind === 'step' && s.source.stepId === step.id,
  );

  return (
    <Panel
      title="Output"
      actions={<button type="button" onClick={onOpenFolder} disabled={!stepStatus?.lastRunId}>Open folder</button>}
    >
      <Field label="Directory" hint="Relative to the project root">
        {(id) => (
          <TextInput id={id} value={directory} onChange={setDirectory}
            onBlur={() => onPatch({ output: directory })} />
        )}
      </Field>

      <Field label="Collision policy" hint="There is no default overwrite path anywhere in laima.">
        {(id) => (
          <Select id={id} value={step.output.collision} options={COLLISIONS}
            onChange={(v) => onPatch({ collision: v })} />
        )}
      </Field>

      <h3>Expected</h3>
      {step.output.formats.length === 0 ? (
        <p className="hint">No format declared — any output file is accepted.</p>
      ) : (
        <p className="summary">
          At least one artifact must be: {step.output.formats.map((f) => <code key={f}>{f}</code>)}
        </p>
      )}

      <h3>Actual</h3>
      {loading ? <Spinner label="Loading artifacts" /> : !stepStatus?.lastRunId ? (
        <Empty title="Never run">
          <p className="hint">{stepStatus?.reason ?? 'This step has no successful run yet.'}</p>
        </Empty>
      ) : artifacts === null || artifacts.artifacts.length === 0 ? (
        <Empty title="No artifacts recorded for the last successful run" />
      ) : (
        <>
          <p className="summary">
            Run <span className="mono">{artifacts.runId}</span> · {artifacts.artifacts.length} artifact(s)
          </p>
          <ul className="file-list">
            {artifacts.artifacts.map((a) => (
              <li key={a.id}>
                <button type="button" className="link mono" onClick={() => onPreview(resolve(project.root, a.relativePath))}>
                  {a.relativePath}
                </button>
                <span className="meta">
                  {formatBytes(a.bytes)} · {a.modality}
                  {a.sha256 ? <> · <span className="mono sha" title={a.sha256}>{a.sha256.slice(0, 12)}…</span></> : null}
                </span>
              </li>
            ))}
          </ul>
          <button type="button" onClick={onUseAsInput} disabled={downstreamExists}>
            {downstreamExists ? 'Already used as an input' : 'Use as the next step\'s input'}
          </button>
        </>
      )}

      {stepStatus ? (
        <p className="summary">
          Freshness: <Badge kind={stepStatus.state === 'up-to-date' ? 'ok' : stepStatus.state === 'stale' ? 'warn' : 'muted'}>
            {stepStatus.state}
          </Badge> — {stepStatus.reason}
        </p>
      ) : null}
    </Panel>
  );
}

function resolve(root: string, relative: string): string {
  return `${root.replace(/\/$/, '')}/${relative}`;
}
