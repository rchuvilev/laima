import { useState } from 'react';
import type { Step, Task, Recipe, JsonSchemaProperty } from '../../../contracts/types.ts';
import type { ModelRecommend, RankedRecipe } from '../../shared/cli/results.ts';
import { Panel, Field, TextInput, Select, Checkbox, Badge, Empty, Spinner } from '../../shared/components/ui.tsx';

/**
 * U04 — the inference column: the target task, the ranked recipes for THIS
 * machine with the reasons, and the typed parameter form.
 *
 * Two things this panel must never do: rank anything itself, or present a
 * candidate as if it worked. Both the order and the wording come from
 * `laima model recommend`.
 */

export const SCRIPT_TASK = 'script';
export const SCRIPT_RECIPE = { id: 'bun-script-transform', version: '1.0.0' };

export type StepKind = 'inference' | 'script';

export function stepKindOf(step: Step): StepKind {
  return step.inference.taskId === SCRIPT_TASK ? 'script' : 'inference';
}

const PROFILES = ['balanced', 'quality', 'speed', 'lightweight'];

export function InferencePanel({
  step, tasks, recommend, recipe, loading, allowCandidate, allowScript,
  onSetAllowCandidate, onSetAllowScript, onPatch, onChangeKind,
}: {
  step: Step;
  tasks: Task[];
  recommend: ModelRecommend | null;
  recipe: Recipe | null;
  loading: boolean;
  allowCandidate: boolean;
  allowScript: boolean;
  onSetAllowCandidate: (v: boolean) => void;
  onSetAllowScript: (v: boolean) => void;
  onPatch: (patch: {
    task?: string; recipe?: string; recipeVersion?: string; profile?: string;
    parameters?: Record<string, unknown>;
  }) => void;
  onChangeKind: (kind: StepKind) => void;
}): React.JSX.Element {
  const kind = stepKindOf(step);
  const selection = step.inference.selection;
  const pinned = selection.kind === 'pinned' ? selection : null;

  return (
    <Panel title="Inference">
      <Field
        label="Step type"
        hint={kind === 'script'
          ? 'A Bun script you wrote processes the input and writes the output.'
          : 'A catalog recipe runs the task. Models are ranked for this machine.'}
      >
        {(id) => (
          <Select
            id={id}
            value={kind}
            options={[
              { value: 'inference', label: 'Inference — a catalog recipe' },
              { value: 'script', label: 'Script — my own Bun script' },
            ]}
            onChange={(v) => onChangeKind(v as StepKind)}
          />
        )}
      </Field>

      {kind === 'script'
        ? <ScriptSettings step={step} allowScript={allowScript} onSetAllowScript={onSetAllowScript} onPatch={onPatch} />
        : (
          <>
            <Field label="Target task">
              {(id) => (
                <Select
                  id={id}
                  value={step.inference.taskId}
                  options={tasks
                    .filter((t) => t.id !== SCRIPT_TASK)
                    .map((t) => ({ value: t.id, label: `${t.title} (${t.family})` }))}
                  onChange={(v) => onPatch({ task: v })}
                />
              )}
            </Field>

            <Field label="Selection" hint="Auto re-ranks for the machine each run. Pinned never changes under you.">
              {(id) => (
                <Select
                  id={id}
                  value={pinned ? 'pinned' : 'auto'}
                  options={[{ value: 'auto', label: 'Auto (ranked)' }, { value: 'pinned', label: 'Pinned recipe' }]}
                  onChange={(v) => {
                    if (v === 'auto') onPatch({ profile: 'balanced' });
                    else {
                      const first = recommend?.ranked[0];
                      if (first) onPatch({ recipe: first.recipeId, recipeVersion: first.version });
                    }
                  }}
                />
              )}
            </Field>

            {pinned ? (
              <p className="summary">
                Pinned to <span className="mono">{pinned.recipeId}</span> @ <span className="mono">{pinned.version}</span>
              </p>
            ) : (
              <Field label="Profile">
                {(id) => (
                  <Select id={id} value={selection.kind === 'auto' ? selection.profile : 'balanced'}
                    options={PROFILES.map((p) => ({ value: p, label: p }))}
                    onChange={(v) => onPatch({ profile: v })} />
                )}
              </Field>
            )}

            <h3>Models for this machine</h3>
            {loading ? <Spinner label="Ranking" /> : recommend === null ? (
              <Empty title="No ranking yet" />
            ) : (
              <RecipeRanking
                recommend={recommend}
                pinnedId={pinned?.recipeId ?? null}
                onPin={(r) => onPatch({ recipe: r.recipeId, recipeVersion: r.version })}
              />
            )}

            <Checkbox
              checked={allowCandidate}
              label="Allow candidate recipes to run (--allow-candidate)"
              onChange={onSetAllowCandidate}
            />
            <p className="hint">
              A candidate has no qualification evidence in this build. Allowing it attempts the run anyway,
              at your own risk; nothing about it is a claim that it works.
            </p>
          </>
        )}

      {recipe ? <Parameters recipe={recipe} values={step.inference.parameters} onPatch={onPatch} /> : null}
    </Panel>
  );
}

/** The script step's own settings, including its trust gate. */
function ScriptSettings({ step, allowScript, onSetAllowScript, onPatch }: {
  step: Step;
  allowScript: boolean;
  onSetAllowScript: (v: boolean) => void;
  onPatch: (patch: { parameters?: Record<string, unknown> }) => void;
}): React.JSX.Element {
  const current = typeof step.inference.parameters.script === 'string' ? step.inference.parameters.script : '';
  const [script, setScript] = useState(current);

  return (
    <>
      <Field
        label="Script path"
        hint="Relative to the project root. It must live inside the project — laima will not run code from outside it."
      >
        {(id) => (
          <TextInput
            id={id}
            value={script}
            placeholder="scripts/transform.ts"
            onChange={setScript}
            onBlur={() => onPatch({ parameters: { ...step.inference.parameters, script } })}
          />
        )}
      </Field>

      <div className="banner banner-warn">
        <p>
          A script step runs code from this project under your own account. Review it before you
          grant trust — opening a project is never enough to execute what it names.
        </p>
        <Checkbox
          checked={allowScript}
          label="I have reviewed this script — allow it to run (--allow-script)"
          onChange={onSetAllowScript}
        />
        <p className="hint">
          This grant lives in this window only. It is deliberately not written to project.json,
          where a copied or downloaded project could carry its own permission.
        </p>
      </div>

      <details>
        <summary>What the script receives</summary>
        <pre className="mono small">{`// one JSON job object on stdin
const job = JSON.parse(await Bun.stdin.text());
// job.inputs    [{ path, relativePath, bytes, mimeType, modality }]
// job.upstream  [{ path, portId, mimeType }]
// job.outputDir the ONLY directory to write to (also $LAIMA_OUTPUT_DIR)
// job.parameters, job.instructions, job.mode, job.projectRoot

for (const input of job.inputs) {
  const text = await Bun.file(input.path).text();
  await Bun.write(job.outputDir + '/' + input.relativePath, text.toUpperCase());
  // optional progress:
  console.log(JSON.stringify({ event: 'progress', unit: 'files', done: 1, total: job.inputs.length }));
}`}</pre>
      </details>
    </>
  );
}

function RecipeRanking({ recommend, pinnedId, onPin }: {
  recommend: ModelRecommend;
  pinnedId: string | null;
  onPin: (r: RankedRecipe) => void;
}): React.JSX.Element {
  if (recommend.ranked.length === 0) {
    return (
      <Empty title="No recipe can run this task here">
        <p className="hint">
          Every candidate was excluded. The reasons are listed below — that is the answer,
          not an error to work around.
        </p>
        <ExcludedList recommend={recommend} />
      </Empty>
    );
  }
  return (
    <>
      <ul className="recipe-list">
        {recommend.ranked.map((r) => (
          <li key={`${r.recipeId}@${r.version}`} className={r.recipeId === pinnedId ? 'recipe pinned' : 'recipe'}>
            <div className="recipe-head">
              <span className="recipe-title">{r.title}</span>
              <Badge kind={r.verified ? 'verified' : 'candidate'}>
                {r.verified ? 'verified' : 'candidate'}
              </Badge>
              <Badge kind={r.installed ? 'ok' : 'muted'}>
                {r.installed ? 'installed' : 'not installed'}
              </Badge>
            </div>
            <div className="recipe-meta">
              <span className="mono">{r.recipeId}</span> · engine <span className="mono">{r.engineId}</span>
              {' · '}score {r.score.total.toFixed(2)}
              {' · '}confidence <Badge kind={r.confidence === 'measured' ? 'ok' : 'warn'}>{r.confidence}</Badge>
            </div>
            <details>
              <summary>Why this rank</summary>
              <ul className="reasons">
                {r.explanation.map((line) => <li key={line}>{line}</li>)}
              </ul>
            </details>
            <button type="button" disabled={r.recipeId === pinnedId} onClick={() => onPin(r)}>
              {r.recipeId === pinnedId ? 'Pinned' : 'Pin this recipe'}
            </button>
          </li>
        ))}
      </ul>
      <ExcludedList recommend={recommend} />
    </>
  );
}

function ExcludedList({ recommend }: { recommend: ModelRecommend }): React.JSX.Element | null {
  if (recommend.excluded.length === 0) return null;
  return (
    <details>
      <summary>{recommend.excluded.length} excluded — and why</summary>
      <ul className="reasons">
        {recommend.excluded.map((e) => (
          <li key={e.recipeId}><span className="mono">{e.recipeId}</span>: {e.reason}</li>
        ))}
      </ul>
    </details>
  );
}

/** Typed fields generated from the recipe's own parameter schema. */
function Parameters({ recipe, values, onPatch }: {
  recipe: Recipe;
  values: Record<string, unknown>;
  onPatch: (patch: { parameters?: Record<string, unknown> }) => void;
}): React.JSX.Element | null {
  const entries = Object.entries(recipe.parameters.properties)
    // `script` has its own first-class field above.
    .filter(([name]) => name !== 'script');
  if (entries.length === 0) return null;

  const required = new Set(recipe.parameters.required ?? []);
  const set = (name: string, value: unknown): void => onPatch({ parameters: { ...values, [name]: value } });

  return (
    <>
      <h3>Parameters</h3>
      {entries.map(([name, schema]) => (
        <ParameterField
          key={name}
          name={name}
          schema={schema}
          required={required.has(name)}
          value={values[name] ?? schema.default}
          onChange={(v) => set(name, v)}
        />
      ))}
    </>
  );
}

function ParameterField({ name, schema, required, value, onChange }: {
  name: string; schema: JsonSchemaProperty; required: boolean;
  value: unknown; onChange: (v: unknown) => void;
}): React.JSX.Element {
  const label = `${schema.title ?? name}${required ? ' *' : ''}`;
  const hint = [
    schema.description,
    schema.minimum !== undefined || schema.maximum !== undefined
      ? `range ${schema.minimum ?? '−∞'}…${schema.maximum ?? '∞'}`
      : null,
  ].filter(Boolean).join(' · ');

  if (schema.type === 'boolean') {
    return (
      <Checkbox checked={value === true} label={label} onChange={onChange} />
    );
  }
  if (schema.type === 'enum' && schema.enum) {
    return (
      <Field label={label} {...(hint ? { hint } : {})}>
        {(id) => (
          <Select id={id} value={String(value ?? '')}
            options={schema.enum!.map((v) => ({ value: String(v), label: String(v) }))}
            onChange={onChange} />
        )}
      </Field>
    );
  }
  if (schema.type === 'number' || schema.type === 'integer') {
    return (
      <Field label={label} {...(hint ? { hint } : {})}>
        {(id) => (
          <TextInput id={id} type="number" value={value === undefined ? '' : String(value)}
            onChange={(v) => onChange(v === '' ? undefined : Number(v))} />
        )}
      </Field>
    );
  }
  return (
    <Field label={label} {...(hint ? { hint } : {})}>
      {(id) => (
        <TextInput id={id} value={value === undefined ? '' : String(value)} onChange={onChange} />
      )}
    </Field>
  );
}
