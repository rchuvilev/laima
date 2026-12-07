import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LaimaEvent, StructuredError, Step, Task, Recipe } from '../../contracts/types.ts';
import { LaimaClient, TransportError, requireNeutralino } from '../shared/cli/client.ts';
import { cmd } from '../shared/cli/argv.ts';
import type {
  ProjectInspect, StepList, TaskList, ContextScan, ModelRecommend,
  RunStatus, ArtifactList, RecipeInspect,
} from '../shared/cli/results.ts';
import { loadPrefs, savePrefs, type Prefs } from '../shared/storage/prefs.ts';
import { ErrorBanner, Empty, Spinner } from '../shared/components/ui.tsx';
import { ProjectTabs } from '../widgets/project-tabs/ProjectTabs.tsx';
import { StepTabs } from '../widgets/step-tabs/StepTabs.tsx';
import { InputPanel } from '../widgets/input-panel/InputPanel.tsx';
import { InferencePanel, SCRIPT_TASK, SCRIPT_RECIPE, type StepKind } from '../widgets/inference-panel/InferencePanel.tsx';
import { OutputPanel } from '../widgets/output-panel/OutputPanel.tsx';
import { CliPanel } from '../widgets/cli-panel/CliPanel.tsx';
import { StatusBar } from '../widgets/status-bar/StatusBar.tsx';
import { AddStepDialog } from './AddStepDialog.tsx';
import { PreviewDialog } from './PreviewDialog.tsx';

/**
 * The GUI's whole job: turn clicks into CLI invocations and render what comes
 * back. There is no selection, persistence or execution logic in this file —
 * every one of those lives behind a `cmd.*` argv and the real CLI.
 */

const MAX_EVENTS = 2000;

export function App(): React.JSX.Element {
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [diagnostics, setDiagnostics] = useState<string[]>([]);
  const client = useMemo(() => new LaimaClient((line) => {
    setDiagnostics((prev) => [...prev.slice(-400), line]);
  }), []);

  const [inspect, setInspect] = useState<Record<string, ProjectInspect>>({});
  const [steps, setSteps] = useState<Record<string, Step[]>>({});
  const [status, setStatus] = useState<Record<string, RunStatus>>({});
  const [tasks, setTasks] = useState<Task[]>([]);
  const [version, setVersion] = useState<string | null>(null);

  const [scan, setScan] = useState<ContextScan | null>(null);
  const [scanning, setScanning] = useState(false);
  const [recommend, setRecommend] = useState<ModelRecommend | null>(null);
  const [ranking, setRanking] = useState(false);
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [artifacts, setArtifacts] = useState<ArtifactList | null>(null);

  const [events, setEvents] = useState<LaimaEvent[]>([]);
  const [error, setError] = useState<StructuredError | null>(null);
  const [lastArgv, setLastArgv] = useState<string[] | null>(null);
  const [runState, setRunState] = useState<string | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);

  const [allowCandidate, setAllowCandidate] = useState(false);
  const [allowScript, setAllowScript] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);

  const busyCount = useRef(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => { savePrefs(prefs); }, [prefs]);

  const activeProject = prefs.activeProject;
  const activeSteps = activeProject ? steps[activeProject] ?? [] : [];
  const activeStepId = activeProject ? prefs.activeStep[activeProject] ?? null : null;
  const activeStep = activeSteps.find((s) => s.id === activeStepId) ?? null;
  const activeInspect = activeProject ? inspect[activeProject] : undefined;

  /** Every CLI call goes through here, so the CLI panel always shows the truth. */
  const call = useCallback(async <T,>(argv: string[], onEvent?: (e: LaimaEvent) => void): Promise<T> => {
    setLastArgv(argv);
    setError(null);
    busyCount.current += 1;
    setBusy(true);
    try {
      return await client.send(argv, onEvent) as T;
    } catch (err) {
      if (err instanceof TransportError) setError(err.structured);
      else setError({ code: 'E_UNAVAILABLE', message: String(err), retryable: false });
      throw err;
    } finally {
      busyCount.current -= 1;
      if (busyCount.current === 0) setBusy(false);
    }
  }, [client]);

  /** Fire-and-forget variant for handlers that must not reject into the void. */
  const run = useCallback(<T,>(argv: string[], then?: (value: T) => void): void => {
    void call<T>(argv).then((v) => then?.(v)).catch(() => undefined);
  }, [call]);

  // ---- boot --------------------------------------------------------------
  useEffect(() => {
    void (async () => {
      try {
        const list = await call<TaskList>(cmd.taskList());
        setTasks(list.tasks);
        const v = await call<{ version: string }>(['--version']);
        setVersion(v.version);
      } catch {
        // The error banner already carries the structured reason.
      }
    })();
  }, [call]);

  // ---- project loading ---------------------------------------------------
  const reloadProject = useCallback(async (path: string): Promise<void> => {
    const [info, list, st] = await Promise.all([
      call<ProjectInspect>(cmd.projectInspect(path)),
      call<StepList>(cmd.stepList(path)),
      call<RunStatus>(cmd.runStatus(path)),
    ]);
    setInspect((prev) => ({ ...prev, [path]: info }));
    setSteps((prev) => ({ ...prev, [path]: list.steps }));
    setStatus((prev) => ({ ...prev, [path]: st }));
    setPrefs((prev) => ({
      ...prev,
      activeStep: {
        ...prev.activeStep,
        [path]: list.steps.some((s) => s.id === prev.activeStep[path])
          ? prev.activeStep[path]!
          : list.steps[0]?.id ?? '',
      },
    }));
  }, [call]);

  useEffect(() => {
    if (activeProject && !inspect[activeProject]) {
      void reloadProject(activeProject).catch(() => undefined);
    }
  }, [activeProject, inspect, reloadProject]);

  // ---- per-step side data -------------------------------------------------
  useEffect(() => {
    if (!activeProject || !activeStep) { setScan(null); setRecommend(null); setRecipe(null); setArtifacts(null); return; }

    // Inventory: only meaningful for a directory source.
    if (activeStep.input.source.kind === 'directory') {
      const input = `${activeProject}/${activeStep.input.source.path}`;
      setScanning(true);
      void call<ContextScan>(cmd.contextScan({
        input,
        recursive: activeStep.input.recursive,
        include: activeStep.input.include,
        exclude: activeStep.input.exclude,
      })).then(setScan).catch(() => setScan(null)).finally(() => setScanning(false));
    } else {
      setScan(null);
    }

    // Ranking: the catalog's answer for THIS machine, never ours.
    if (activeStep.inference.taskId !== SCRIPT_TASK) {
      setRanking(true);
      const selection = activeStep.inference.selection;
      void call<ModelRecommend>(cmd.modelRecommend({
        task: activeStep.inference.taskId,
        ...(selection.kind === 'auto' ? { profile: selection.profile } : {}),
      })).then(setRecommend).catch(() => setRecommend(null)).finally(() => setRanking(false));
    } else {
      setRecommend(null);
    }

    // The parameter schema of whichever recipe is pinned.
    const selection = activeStep.inference.selection;
    const pinned = selection.kind === 'pinned'
      ? { id: selection.recipeId, version: selection.version }
      : activeStep.inference.taskId === SCRIPT_TASK ? SCRIPT_RECIPE : null;
    if (pinned) {
      void call<RecipeInspect>(cmd.recipeInspect(pinned.id, pinned.version))
        .then((r) => setRecipe(r.recipe)).catch(() => setRecipe(null));
    } else {
      setRecipe(null);
    }

    const lastRun = status[activeProject]?.steps.find((s) => s.stepId === activeStep.id)?.lastRunId;
    if (lastRun) {
      void call<ArtifactList>(cmd.artifactList(activeProject, lastRun))
        .then(setArtifacts).catch(() => setArtifacts(null));
    } else {
      setArtifacts(null);
    }
    // `status` is intentionally not a dependency: it changes on every run and
    // would re-scan the whole column each time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject, activeStep, call]);

  // ---- actions -----------------------------------------------------------
  const openProject = useCallback(async (): Promise<void> => {
    try {
      const neu = requireNeutralino();
      const path = await neu.os.showFolderDialog('Open a laima project');
      if (!path) return;
      setPrefs((prev) => ({
        ...prev,
        openProjects: prev.openProjects.includes(path) ? prev.openProjects : [...prev.openProjects, path],
        activeProject: path,
      }));
      await reloadProject(path);
    } catch (err) {
      if (err instanceof TransportError) setError(err.structured);
    }
  }, [reloadProject]);

  const createProject = useCallback(async (): Promise<void> => {
    try {
      const neu = requireNeutralino();
      const path = await neu.os.showFolderDialog('Choose a folder for the new project');
      if (!path) return;
      const name = path.split('/').filter(Boolean).pop() ?? 'project';
      await call(cmd.projectCreate({ project: path, name }));
      setPrefs((prev) => ({
        ...prev,
        openProjects: prev.openProjects.includes(path) ? prev.openProjects : [...prev.openProjects, path],
        activeProject: path,
      }));
      await reloadProject(path);
    } catch (err) {
      if (err instanceof TransportError) setError(err.structured);
    }
  }, [call, reloadProject]);

  const patchStep = useCallback((patch: Parameters<typeof cmd.stepUpdate>[2]): void => {
    if (!activeProject || !activeStep) return;
    const argv = cmd.stepUpdate(activeProject, activeStep.id, {
      ...patch,
      ...(patch.parameters !== undefined ? { parameters: JSON.stringify(patch.parameters) } : {}),
    } as Parameters<typeof cmd.stepUpdate>[2]);
    void call(argv).then(() => reloadProject(activeProject)).catch(() => undefined);
  }, [activeProject, activeStep, call, reloadProject]);

  /**
   * Switching a step between "inference" and "script" is just a task + pinned
   * recipe change — the project schema has no notion of a step "type", and
   * inventing one in the GUI would be exactly the duplicated domain logic the
   * architecture forbids.
   */
  const changeKind = useCallback((kind: StepKind): void => {
    if (!activeProject || !activeStep) return;
    if (kind === 'script') {
      run(cmd.stepUpdate(activeProject, activeStep.id, {
        recipe: SCRIPT_RECIPE.id, recipeVersion: SCRIPT_RECIPE.version,
        parameters: JSON.stringify({ script: 'scripts/transform.ts' }),
      }), () => void reloadProject(activeProject));
    } else {
      run(cmd.stepUpdate(activeProject, activeStep.id, { profile: 'balanced', parameters: '{}' }),
        () => void reloadProject(activeProject));
    }
  }, [activeProject, activeStep, run, reloadProject]);

  const patchTask = useCallback((task: string): void => {
    if (!activeProject || !activeStep) return;
    // `step update` cannot change the task id, so this is a replace: remove and
    // re-add at the same position, which is what the CLI actually supports.
    setError({
      code: 'E_INVALID_ARGUMENT',
      message: 'changing the task of an existing step is not supported by the CLI',
      hint: `Add a new step with task "${task}" and remove this one. laima will not fake an operation its CLI does not have.`,
      retryable: false,
    });
  }, [activeProject, activeStep]);

  const executeRun = useCallback((opts: { step?: string; outdated?: boolean; dryRun?: boolean }): void => {
    if (!activeProject) return;
    setEvents([]);
    setRunState('running');
    const argv = cmd.run(activeProject, {
      ...opts,
      allowCandidate,
      allowScript,
    });
    setCancelId(client.peekNextId());
    void call(argv, (e) => {
      setEvents((prev) => [...prev.slice(-MAX_EVENTS), e]);
      if (e.event === 'run.completed') setRunState('succeeded');
      if (e.event === 'run.failed') setRunState('failed');
      if (e.event === 'run.cancelled') setRunState('cancelled');
    })
      .then(() => { setRunState((s) => (s === 'running' ? 'succeeded' : s)); })
      .catch(() => { setRunState('failed'); })
      .finally(() => {
        setCancelId(null);
        void reloadProject(activeProject).catch(() => undefined);
      });
  }, [activeProject, allowCandidate, allowScript, call, client, reloadProject]);

  // ---- render ------------------------------------------------------------
  if (!globalThis.Neutralino) {
    return (
      <div className="fatal">
        <h1>laima</h1>
        <p>This page needs the Neutralino shell to reach the laima CLI.</p>
        <p className="hint">Start it with <code>npm run dev:ui</code>. Opening ui/index.html directly cannot work:
          the GUI has no domain logic of its own and must talk to the real CLI.</p>
      </div>
    );
  }

  return (
    <div className="app">
      <ProjectTabs
        projects={prefs.openProjects}
        loaded={inspect}
        active={activeProject}
        onSelect={(path) => setPrefs((p) => ({ ...p, activeProject: path }))}
        onClose={(path) => setPrefs((p) => ({
          ...p,
          openProjects: p.openProjects.filter((x) => x !== path),
          activeProject: p.activeProject === path
            ? p.openProjects.filter((x) => x !== path)[0] ?? null
            : p.activeProject,
        }))}
        onOpen={() => void openProject()}
        onCreate={() => void createProject()}
      />

      {error ? <ErrorBanner error={error} onDismiss={() => setError(null)} /> : null}

      <main className="workspace">
        {!activeProject ? (
          <Empty title="No project open">
            <p className="hint">Open a folder that contains a project.json, or create a new project.</p>
            <button type="button" onClick={() => void openProject()}>Open…</button>
            <button type="button" onClick={() => void createProject()}>New…</button>
          </Empty>
        ) : !activeInspect ? (
          <Spinner label="Loading project" />
        ) : activeInspect.steps.length === 0 ? (
          <Empty title="This project has no steps yet">
            <button type="button" onClick={() => setAddOpen(true)}>Add the first step</button>
          </Empty>
        ) : !activeStep ? (
          <Empty title="Select a step" />
        ) : (
          <div className="columns" style={{ gridTemplateColumns: prefs.columns.map((c) => `${c}fr`).join(' ') }}>
            <InputPanel
              step={activeStep}
              project={activeInspect}
              scan={scan}
              scanning={scanning}
              onPatch={patchStep}
              onRescan={() => {
                if (activeStep.input.source.kind !== 'directory') return;
                setScanning(true);
                void call<ContextScan>(cmd.contextScan({
                  input: `${activeProject}/${activeStep.input.source.path}`,
                  recursive: activeStep.input.recursive,
                  include: activeStep.input.include,
                  exclude: activeStep.input.exclude,
                })).then(setScan).catch(() => undefined).finally(() => setScanning(false));
              }}
              onPickFolder={() => {
                void (async () => {
                  const neu = requireNeutralino();
                  const picked = await neu.os.showFolderDialog('Choose the input folder',
                    { defaultPath: activeInspect.root });
                  if (!picked) return;
                  if (!picked.startsWith(activeInspect.root)) {
                    setError({
                      code: 'E_PATH_FORBIDDEN',
                      message: 'the input folder must be inside the project',
                      hint: 'Project files use relative paths so a project stays portable.',
                      retryable: false,
                    });
                    return;
                  }
                  setError({
                    code: 'E_INVALID_ARGUMENT',
                    message: 'changing a step\'s input folder is not exposed by `step update`',
                    hint: 'Re-create the step with the new --input, or edit project.json directly.',
                    retryable: false,
                  });
                })();
              }}
            />

            <InferencePanel
              step={activeStep}
              tasks={tasks}
              recommend={recommend}
              recipe={recipe}
              loading={ranking}
              allowCandidate={allowCandidate}
              allowScript={allowScript}
              onSetAllowCandidate={setAllowCandidate}
              onSetAllowScript={setAllowScript}
              onChangeKind={changeKind}
              onPatch={(patch) => {
                if (patch.task) { patchTask(patch.task); return; }
                patchStep(patch as Parameters<typeof cmd.stepUpdate>[2]);
              }}
            />

            <OutputPanel
              step={activeStep}
              project={activeInspect}
              status={activeProject ? status[activeProject] ?? null : null}
              artifacts={artifacts}
              loading={busy && artifacts === null}
              onPatch={patchStep}
              onOpenFolder={() => {
                void requireNeutralino().os.open(`${activeInspect.root}/${activeStep.output.directory}`)
                  .catch(() => undefined);
              }}
              onUseAsInput={() => setAddOpen(true)}
              onPreview={setPreview}
            />
          </div>
        )}
      </main>

      {activeInspect ? (
        <div className="toolbar">
          <button type="button" disabled={busy} onClick={() => executeRun({ dryRun: true })}>Dry run</button>
          <button type="button" disabled={busy || !activeStep} onClick={() => executeRun({ step: activeStep?.id })}>
            Run step
          </button>
          <button type="button" disabled={busy} onClick={() => executeRun({})}>Run all</button>
          <button type="button" disabled={busy} onClick={() => executeRun({ outdated: true })}>Run outdated</button>
          <button type="button" disabled={busy} onClick={() => run(cmd.projectValidate(activeInspect.root))}>
            Validate
          </button>
        </div>
      ) : null}

      {activeInspect ? (
        <StepTabs
          project={activeInspect}
          active={activeStepId}
          busy={busy}
          onSelect={(stepId) => setPrefs((p) => ({
            ...p, activeStep: { ...p.activeStep, [activeInspect.root]: stepId },
          }))}
          onAdd={() => setAddOpen(true)}
          onDuplicate={(stepId) => run(cmd.stepDuplicate(activeProject!, stepId, `${stepId}-copy`),
            () => void reloadProject(activeProject!))}
          onRemove={(stepId) => run(cmd.stepRemove(activeProject!, stepId),
            () => void reloadProject(activeProject!))}
          onMove={(stepId, to) => run(cmd.stepMove(activeProject!, stepId, to),
            () => void reloadProject(activeProject!))}
          onToggle={(stepId, enabled) => run(cmd.stepEnable(activeProject!, stepId, enabled),
            () => void reloadProject(activeProject!))}
        />
      ) : null}

      <CliPanel
        lastArgv={lastArgv}
        events={events}
        diagnostics={diagnostics}
        onClear={() => { setEvents([]); setDiagnostics([]); }}
      />

      <StatusBar
        status={client.status}
        version={version}
        busy={busy}
        runState={runState}
        onCancel={cancelId ? () => { void client.cancel(cancelId); } : null}
      />

      {addOpen && activeProject ? (
        <AddStepDialog
          tasks={tasks}
          existing={activeSteps}
          onCancel={() => setAddOpen(false)}
          onSubmit={(spec) => {
            setAddOpen(false);
            run(cmd.stepAdd(activeProject, spec), () => void reloadProject(activeProject));
          }}
        />
      ) : null}

      {preview ? <PreviewDialog path={preview} onClose={() => setPreview(null)} /> : null}
    </div>
  );
}
