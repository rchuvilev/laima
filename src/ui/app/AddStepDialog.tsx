import { useEffect, useRef, useState } from 'react';
import type { Step, Task } from '../../contracts/types.ts';
import { Field, TextInput, Select, Checkbox } from '../shared/components/ui.tsx';
import { SCRIPT_TASK, SCRIPT_RECIPE, type StepKind } from '../widgets/inference-panel/InferencePanel.tsx';

/**
 * A native <dialog>, so focus trapping, Escape and the backdrop come from the
 * platform instead of a hand-rolled modal.
 *
 * `step add` is the only place the task is chosen, because the CLI's
 * `step update` deliberately cannot change it.
 */
export function AddStepDialog({ tasks, existing, onCancel, onSubmit }: {
  tasks: Task[];
  existing: Step[];
  onCancel: () => void;
  onSubmit: (spec: {
    id: string; task: string; name?: string; input?: string; fromStep?: string;
    output?: string; mode?: string; recipe?: string; recipeVersion?: string; recursive?: boolean;
  }) => void;
}): React.JSX.Element {
  const ref = useRef<HTMLDialogElement>(null);
  const [kind, setKind] = useState<StepKind>('inference');
  const [id, setId] = useState('');
  const [task, setTask] = useState('chunk');
  const [sourceKind, setSourceKind] = useState<'directory' | 'step'>('directory');
  const [input, setInput] = useState('context/source');
  const [fromStep, setFromStep] = useState(existing[existing.length - 1]?.id ?? '');
  const [output, setOutput] = useState('context/output');
  const [mode, setMode] = useState('batch');
  const [recursive, setRecursive] = useState(false);

  useEffect(() => { ref.current?.showModal(); }, []);

  const selectedTask = tasks.find((t) => t.id === (kind === 'script' ? SCRIPT_TASK : task));
  const modes = selectedTask?.modes ?? ['batch'];
  const idError = validateId(id, existing);

  return (
    <dialog ref={ref} className="dialog" onCancel={onCancel} onClose={onCancel}>
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (idError) return;
          onSubmit({
            id,
            task: kind === 'script' ? SCRIPT_TASK : task,
            name: id,
            ...(sourceKind === 'directory' ? { input } : { fromStep }),
            output,
            mode: modes.includes(mode as never) ? mode : modes[0]!,
            recursive,
            ...(kind === 'script'
              ? { recipe: SCRIPT_RECIPE.id, recipeVersion: SCRIPT_RECIPE.version }
              : {}),
          });
        }}
      >
        <h2>Add a step</h2>

        <Field label="Step type">
          {(fid) => (
            <Select id={fid} value={kind} onChange={(v) => setKind(v as StepKind)}
              options={[
                { value: 'inference', label: 'Inference — a catalog recipe' },
                { value: 'script', label: 'Script — my own Bun script' },
              ]} />
          )}
        </Field>

        <Field label="Step id" hint={idError ?? 'Lowercase id, stable forever. Renaming it later is cosmetic.'}>
          {(fid) => <TextInput id={fid} value={id} onChange={setId} placeholder="transcribe" />}
        </Field>

        {kind === 'inference' ? (
          <Field label="Task">
            {(fid) => (
              <Select id={fid} value={task} onChange={setTask}
                options={tasks.filter((t) => t.id !== SCRIPT_TASK)
                  .map((t) => ({ value: t.id, label: `${t.title} (${t.family})` }))} />
            )}
          </Field>
        ) : (
          <p className="hint">
            A script step is the <code>{SCRIPT_TASK}</code> task pinned to{' '}
            <code>{SCRIPT_RECIPE.id}</code>. Set the script path after adding it,
            and grant trust before running.
          </p>
        )}

        <Field label="Input source">
          {(fid) => (
            <Select id={fid} value={sourceKind} onChange={(v) => setSourceKind(v as 'directory' | 'step')}
              options={[
                { value: 'directory', label: 'A folder in the project' },
                ...(existing.length > 0 ? [{ value: 'step', label: 'The output of an earlier step' }] : []),
              ]} />
          )}
        </Field>

        {sourceKind === 'directory' ? (
          <Field label="Input folder" hint="Relative to the project root">
            {(fid) => <TextInput id={fid} value={input} onChange={setInput} />}
          </Field>
        ) : (
          <Field label="Upstream step">
            {(fid) => (
              <Select id={fid} value={fromStep} onChange={setFromStep}
                options={existing.map((s) => ({ value: s.id, label: s.name }))} />
            )}
          </Field>
        )}

        <Field label="Output folder" hint="Relative to the project root">
          {(fid) => <TextInput id={fid} value={output} onChange={setOutput} />}
        </Field>

        <Field label="Mode">
          {(fid) => (
            <Select id={fid} value={modes.includes(mode as never) ? mode : modes[0]!} onChange={setMode}
              options={modes.map((m) => ({ value: m, label: m }))} />
          )}
        </Field>

        {sourceKind === 'directory'
          ? <Checkbox checked={recursive} label="Recurse into subdirectories" onChange={setRecursive} />
          : null}

        <div className="dialog-actions">
          <button type="button" onClick={onCancel}>Cancel</button>
          <button type="submit" disabled={idError !== null}>Add step</button>
        </div>
      </form>
    </dialog>
  );
}

function validateId(id: string, existing: Step[]): string | null {
  if (id.length === 0) return 'An id is required.';
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(id)) return 'Use lowercase letters, digits, dot, dash or underscore.';
  if (existing.some((s) => s.id === id)) return 'That id is already used in this project.';
  return null;
}
