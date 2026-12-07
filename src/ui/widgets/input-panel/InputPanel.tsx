import { useState } from 'react';
import type { Step } from '../../../contracts/types.ts';
import type { ContextScan, ProjectInspect } from '../../shared/cli/results.ts';
import { Panel, Field, TextInput, Select, Checkbox, Badge, Empty, Spinner, formatBytes } from '../../shared/components/ui.tsx';

/**
 * U03 — the input column: where the files come from, which ones are selected,
 * and (just as important) which are skipped and exactly why.
 *
 * The inventory is never computed here. It is whatever `laima context scan`
 * reported, including its skip reasons, so the GUI and the CLI can never
 * disagree about what a step will read.
 */

const MODES = ['batch', 'context', 'aggregate', 'stream'];
const MODALITIES = [
  'auto', 'text', 'code', 'document', 'image', 'audio', 'video', 'mesh', 'table',
  'json', 'timeseries', 'tensor', 'embedding', 'mask', 'annotation', 'observation',
  'action', 'event', 'mixed',
];

export function InputPanel({ step, project, scan, scanning, onPatch, onRescan, onPickFolder }: {
  step: Step;
  project: ProjectInspect;
  scan: ContextScan | null;
  scanning: boolean;
  onPatch: (patch: { mode?: string; modality?: string; include?: string[]; exclude?: string[]; recursive?: boolean; instructions?: string }) => void;
  onRescan: () => void;
  onPickFolder: () => void;
}): React.JSX.Element {
  const [include, setInclude] = useState(step.input.include.join(', '));
  const [exclude, setExclude] = useState(step.input.exclude.join(', '));
  const [instructions, setInstructions] = useState(step.input.instructions ?? '');

  const fromStep = step.input.source.kind === 'step';
  const upstream = fromStep ? project.steps.find((s) => s.id === (step.input.source as { stepId: string }).stepId) : null;

  return (
    <Panel
      title="Input"
      actions={<button type="button" onClick={onRescan} disabled={scanning || fromStep}>Rescan</button>}
    >
      <Field label="Source">
        {() => (fromStep ? (
          <p className="readonly">
            Output of step <strong>{(step.input.source as { stepId: string }).stepId}</strong>
            {upstream ? <> — <Badge kind="muted">{upstream.status}</Badge></> : null}
            <span className="hint">
              Resolved from that step&apos;s last successful run manifest, never by listing a folder.
            </span>
          </p>
        ) : (
          <div className="row">
            <TextInput value={(step.input.source as { path: string }).path} onChange={() => undefined} disabled />
            <button type="button" onClick={onPickFolder} title="Choose a folder inside the project">Browse…</button>
          </div>
        ))}
      </Field>

      <div className="grid-2">
        <Field label="Mode" hint="batch = one output per file · aggregate = one output for all · context = one request">
          {(id) => <Select id={id} value={step.input.mode} options={MODES.map((m) => ({ value: m, label: m }))}
            onChange={(v) => onPatch({ mode: v })} />}
        </Field>
        <Field label="Modality" hint="auto detects from the files themselves">
          {(id) => <Select id={id} value={step.input.modality} options={MODALITIES.map((m) => ({ value: m, label: m }))}
            onChange={(v) => onPatch({ modality: v })} />}
        </Field>
      </div>

      <Field label="Include globs" hint="Comma separated, e.g. **/*.txt">
        {(id) => <TextInput id={id} value={include} onChange={setInclude} placeholder="**/*"
          onBlur={() => onPatch({ include: splitList(include) })} />}
      </Field>
      <Field label="Exclude globs" hint="Comma separated">
        {(id) => <TextInput id={id} value={exclude} onChange={setExclude} placeholder="**/*.tmp"
          onBlur={() => onPatch({ exclude: splitList(exclude) })} />}
      </Field>

      <Checkbox checked={step.input.recursive} label="Recurse into subdirectories"
        onChange={(v) => onPatch({ recursive: v })} />

      <Field label="Instructions" hint="Free text passed to the recipe. Optional.">
        {(id) => (
          <textarea id={id} rows={3} value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            onBlur={() => onPatch({ instructions })} />
        )}
      </Field>

      <h3>Inventory</h3>
      {fromStep ? (
        <Empty title="Resolved at run time">
          <p className="hint">
            This step reads another step&apos;s output. The exact files come from that step&apos;s
            last successful run, so there is nothing to scan until it has run.
          </p>
        </Empty>
      ) : scanning ? (
        <Spinner label="Scanning" />
      ) : scan === null ? (
        <Empty title="Not scanned yet"><button type="button" onClick={onRescan}>Scan now</button></Empty>
      ) : (
        <>
          <p className="summary">
            <strong>{scan.files.length}</strong> selected ({formatBytes(scan.totalBytes)})
            {scan.skipped.length > 0 ? <> · <strong>{scan.skipped.length}</strong> skipped</> : null}
            {scan.modalities.length > 0 ? <> · {scan.modalities.join(', ')}</> : null}
            {scan.truncated ? <> · <Badge kind="warn">truncated</Badge></> : null}
          </p>
          <ul className="file-list">
            {scan.files.map((f) => (
              <li key={f.relativePath}>
                <span className="mono">{f.relativePath}</span>
                <span className="meta">
                  {formatBytes(f.bytes)} · {f.modality}
                  {f.typeMismatch ? <> · <Badge kind="warn" title="The extension disagrees with the detected content">type mismatch</Badge></> : null}
                </span>
              </li>
            ))}
          </ul>
          {scan.skipped.length > 0 ? (
            <details>
              <summary>{scan.skipped.length} skipped — and why</summary>
              <ul className="file-list muted">
                {scan.skipped.map((s) => (
                  <li key={s.relativePath}>
                    <span className="mono">{s.relativePath}</span>
                    <span className="meta">{s.reason}{s.detail ? `: ${s.detail}` : ''}</span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      )}
    </Panel>
  );
}

function splitList(value: string): string[] {
  return value.split(',').map((s) => s.trim()).filter(Boolean);
}
