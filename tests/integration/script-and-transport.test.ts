import { describe, expect, test, beforeEach, afterEach } from 'bun:test';
import { mkdtemp, rm, mkdir, writeFile, readFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createProject, saveProject, addStep, loadProject } from '../../src/core/project/store.ts';
import { makeStep } from '../../src/core/project/step-factory.ts';
import { runStep } from '../../src/core/run/runner.ts';
import { LaimaError } from '../../src/contracts/errors.ts';
import type { Project, Step, LaimaEvent } from '../../src/contracts/types.ts';
import type { ProjectLayout } from '../../src/core/paths.ts';

/**
 * THIS FILE IS THE QUALIFICATION EVIDENCE for `bun-script-transform`.
 *
 * It qualifies laima's side of a script step — the stdin job contract, output
 * collection from staging, and both halves of the trust gate — by running the
 * real runner against the real filesystem. What a user's script then does is
 * their code, and the recipe's qualification note says exactly that.
 *
 * It also exercises the `request` transport end to end against the real CLI
 * binary, because that is the GUI's only channel: if it regresses, every
 * screen in the WebView goes dark at once.
 */

const CLI = resolve(import.meta.dir, '../../src/cli/index.ts');

let dir: string;
let project: Project;
let layout: ProjectLayout;

async function addAndSave(step: Step): Promise<void> {
  const loaded = await loadProject(dir);
  project = await saveProject(layout, addStep(loaded.project, step), loaded.project.revision);
}

function scriptStep(id: string, scriptPath: string, extra: Record<string, unknown> = {}): Step {
  return makeStep({
    id,
    taskId: 'script',
    inputPath: 'context/source',
    outputDirectory: 'context/out',
    mode: 'batch',
    recipeId: 'bun-script-transform',
    recipeVersion: '1.0.0',
    parameters: { script: scriptPath, ...extra },
  });
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'laima-script-'));
  const created = await createProject(dir, 'stest', 'Script tests');
  project = created.project;
  layout = created.layout;
  await mkdir(join(dir, 'context/source'), { recursive: true });
  await mkdir(join(dir, 'scripts'), { recursive: true });
  await writeFile(join(dir, 'context/source/a.txt'), 'hello world');
  await writeFile(join(dir, 'context/source/b.txt'), 'second file');
});

afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('script steps (Bun script as the step processor)', () => {
  const UPPERCASE = `
const job = JSON.parse(await Bun.stdin.text());
if (job.v !== 1) throw new Error('unexpected job version');
for (const input of job.inputs) {
  const text = await Bun.file(input.path).text();
  await Bun.write(job.outputDir + '/' + input.relativePath, text.toUpperCase());
  console.log(JSON.stringify({ event: 'progress', unit: 'files', done: 1, total: job.inputs.length }));
}
`;

  test('runs a real script and publishes what it wrote', async () => {
    await writeFile(join(dir, 'scripts/upper.ts'), UPPERCASE);
    await addAndSave(scriptStep('upper', 'scripts/upper.ts'));

    const events: LaimaEvent[] = [];
    const result = await runStep({
      project, layout, step: project.steps[0]!,
      allowScript: true,
      onEvent: (e) => events.push(e),
    });

    expect(result.run.state).toBe('succeeded');
    expect(result.run.outputs.length).toBe(2);

    const published = join(layout.root, 'context/out', result.run.id, 'a.txt');
    expect(await readFile(published, 'utf8')).toBe('HELLO WORLD');

    // The script's own progress lines were parsed into real events.
    expect(events.some((e) => e.event === 'inference.progress')).toBe(true);
  });

  test('the job on stdin carries the inputs, mode and parameters', async () => {
    // The script asserts the contract itself, then proves it ran by writing.
    await writeFile(join(dir, 'scripts/contract.ts'), `
const job = JSON.parse(await Bun.stdin.text());
const ok = job.v === 1
  && job.mode === 'batch'
  && job.parameters.greeting === 'hei'
  && job.inputs.length === 2
  && job.inputs.every((i) => i.path.startsWith('/') && typeof i.bytes === 'number')
  && job.outputDir === process.env.LAIMA_OUTPUT_DIR;
await Bun.write(job.outputDir + '/contract.json', JSON.stringify({ ok }));
`);
    await addAndSave(scriptStep('contract', 'scripts/contract.ts', { greeting: 'hei' }));

    const result = await runStep({ project, layout, step: project.steps[0]!, allowScript: true });
    const written = join(layout.root, 'context/out', result.run.id, 'contract.json');
    expect(JSON.parse(await readFile(written, 'utf8'))).toEqual({ ok: true });
  });

  test('refuses to run without --allow-script', async () => {
    await writeFile(join(dir, 'scripts/upper.ts'), UPPERCASE);
    await addAndSave(scriptStep('upper', 'scripts/upper.ts'));

    const err = await runStep({ project, layout, step: project.steps[0]! }).catch((e) => e as LaimaError);
    expect(err).toBeInstanceOf(LaimaError);
    expect((err as LaimaError).code).toBe('E_APPROVAL_REQUIRED');
    expect((err as LaimaError).message).toContain('trust grant');
  });

  test('a project that was never run leaves no output when the grant is missing', async () => {
    await writeFile(join(dir, 'scripts/evil.ts'), `await Bun.write('${join(dir, 'PWNED')}', 'x');`);
    await addAndSave(scriptStep('evil', 'scripts/evil.ts'));

    await runStep({ project, layout, step: project.steps[0]! }).catch(() => null);
    expect(await Bun.file(join(dir, 'PWNED')).exists()).toBe(false);
  });

  test('refuses a script outside the project root', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'laima-outside-'));
    await writeFile(join(outside, 'x.ts'), 'await Bun.write("out.txt", "x");');
    try {
      await addAndSave(scriptStep('escape', join(outside, 'x.ts')));
      const err = await runStep({ project, layout, step: project.steps[0]!, allowScript: true })
        .catch((e) => e as LaimaError);
      expect((err as LaimaError).code).toBe('E_PATH_FORBIDDEN');
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  test('refuses a relative path that climbs out of the project', async () => {
    await addAndSave(scriptStep('climb', '../../../../etc/profile'));
    const err = await runStep({ project, layout, step: project.steps[0]!, allowScript: true })
      .catch((e) => e as LaimaError);
    expect((err as LaimaError).code).toBe('E_PATH_FORBIDDEN');
  });

  test('refuses a symlink that points outside the project', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'laima-outside-'));
    await writeFile(join(outside, 'x.ts'), 'await Bun.write("out.txt", "x");');
    await symlink(join(outside, 'x.ts'), join(dir, 'scripts/link.ts'));
    try {
      await addAndSave(scriptStep('link', 'scripts/link.ts'));
      const err = await runStep({ project, layout, step: project.steps[0]!, allowScript: true })
        .catch((e) => e as LaimaError);
      expect((err as LaimaError).code).toBe('E_PATH_FORBIDDEN');
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  test('a failing script fails the run and publishes nothing', async () => {
    await writeFile(join(dir, 'scripts/boom.ts'), 'process.exit(3);');
    await addAndSave(scriptStep('boom', 'scripts/boom.ts'));

    const err = await runStep({ project, layout, step: project.steps[0]!, allowScript: true })
      .catch((e) => e as LaimaError);
    expect((err as LaimaError).code).toBe('E_EXECUTION_FAILED');
    expect(await Bun.file(join(layout.root, 'context/out')).exists()).toBe(false);
  });

  test('a script that writes nothing is a failure, not an empty success', async () => {
    await writeFile(join(dir, 'scripts/silent.ts'), 'await Bun.stdin.text();');
    await addAndSave(scriptStep('silent', 'scripts/silent.ts'));

    const err = await runStep({ project, layout, step: project.steps[0]!, allowScript: true })
      .catch((e) => e as LaimaError);
    expect((err as LaimaError).code).toBe('E_OUTPUT_MISSING');
  });
});

// ---------------------------------------------------------------------------
// The GUI transport, against the real CLI process.
// ---------------------------------------------------------------------------

interface TransportSession {
  send(line: string): void;
  close(): Promise<LaimaEvent[]>;
}

function openTransport(): TransportSession {
  const proc = Bun.spawn({
    cmd: [process.execPath, 'run', CLI, 'request', '--stdin', '--format', 'jsonl'],
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    send(line: string) { proc.stdin.write(`${line}\n`); proc.stdin.flush(); },
    async close() {
      await proc.stdin.end();
      const text = await new Response(proc.stdout).text();
      await proc.exited;
      return text.split('\n').filter((l) => l.trim().length > 0).map((l) => JSON.parse(l) as LaimaEvent);
    },
  };
}

describe('request transport (the GUI channel)', () => {
  test('dispatches a request and answers with a correlated terminal event', async () => {
    const t = openTransport();
    t.send(JSON.stringify({ id: 'q1', argv: ['task', 'list'] }));
    const events = await t.close();

    const mine = events.filter((e) => e.requestId === 'q1');
    expect(mine[0]!.event).toBe('request.accepted');
    expect(mine.at(-1)!.event).toBe('request.result');
    // seq is monotonic from 1 within the request.
    expect(mine.map((e) => e.seq)).toEqual(mine.map((_, i) => i + 1));
    // Exactly one terminal event.
    expect(mine.filter((e) => e.event === 'request.result' || e.event === 'request.error').length).toBe(1);
  });

  test('keeps two requests apart and answers both', async () => {
    const t = openTransport();
    t.send(JSON.stringify({ id: 'a', argv: ['task', 'list'] }));
    t.send(JSON.stringify({ id: 'b', argv: ['recipe', 'list'] }));
    const events = await t.close();

    for (const id of ['a', 'b']) {
      const mine = events.filter((e) => e.requestId === id);
      expect(mine.at(-1)!.event, `request ${id}`).toBe('request.result');
      expect(mine[0]!.seq, `request ${id}`).toBe(1);
    }
  });

  test('a failing command becomes request.error, not a dead stream', async () => {
    const t = openTransport();
    t.send(JSON.stringify({ id: 'bad', argv: ['project', 'inspect', '--project', '/nonexistent-xyz'] }));
    const events = await t.close();

    const terminal = events.filter((e) => e.requestId === 'bad').at(-1)!;
    expect(terminal.event).toBe('request.error');
    expect(typeof (terminal.data as { code?: string }).code).toBe('string');
  });

  test('an unknown command is reported against its own request id', async () => {
    const t = openTransport();
    t.send(JSON.stringify({ id: 'nope', argv: ['definitely-not-a-command'] }));
    const events = await t.close();

    const mine = events.filter((e) => e.requestId === 'nope');
    expect(mine.at(-1)!.event).toBe('request.error');
    expect((mine.at(-1)!.data as { code: string }).code).toBe('E_INVALID_ARGUMENT');
  });

  test('a malformed line is answered, never silently swallowed', async () => {
    const t = openTransport();
    t.send('{not json');
    t.send(JSON.stringify({ id: 'after', argv: ['task', 'list'] }));
    const events = await t.close();

    expect(events.some((e) => e.event === 'request.error')).toBe(true);
    // The transport survives it and still serves the next request.
    expect(events.filter((e) => e.requestId === 'after').at(-1)!.event).toBe('request.result');
  });

  test('shell metacharacters in an argument stay data', async () => {
    // The classic injection: if any layer built a shell string, this would run
    // `id`. It must come back as an ordinary "not found" path instead.
    const t = openTransport();
    t.send(JSON.stringify({ id: 'inject', argv: ['project', 'inspect', '--project', '/tmp/$(id); rm -rf /'] }));
    const events = await t.close();

    const terminal = events.filter((e) => e.requestId === 'inject').at(-1)!;
    expect(terminal.event).toBe('request.error');
    // Reported verbatim as a directory name (minus the trailing slash that
    // path normalisation drops) — never expanded, never executed.
    const message = String((terminal.data as { message: string }).message);
    expect(message).toContain('$(id); rm -rf');
    expect((terminal.data as { code: string }).code).toBe('E_NOT_FOUND');
  });

  test('answers a global-only request like the command line does', async () => {
    // Regression: `["--version"]` used to route as a command, and since
    // extractGlobals strips it, the transport reported `unknown command ""`.
    const t = openTransport();
    t.send(JSON.stringify({ id: 'v', argv: ['--version'] }));
    t.send(JSON.stringify({ id: 'h', argv: ['--help'] }));
    const events = await t.close();

    const version = events.filter((e) => e.requestId === 'v').at(-1)!;
    expect(version.event).toBe('request.result');
    expect(typeof (version.data as { version: string }).version).toBe('string');

    const help = events.filter((e) => e.requestId === 'h').at(-1)!;
    expect(help.event).toBe('request.result');
    expect(String((help.data as { help: string }).help)).toContain('Commands:');
  });

  test('an empty argv is refused with a usable hint', async () => {
    const t = openTransport();
    t.send(JSON.stringify({ id: 'empty', argv: [] }));
    const events = await t.close();
    const terminal = events.filter((e) => e.requestId === 'empty').at(-1)!;
    expect(terminal.event).toBe('request.error');
    expect((terminal.data as { code: string }).code).toBe('E_SCHEMA_INVALID');
  });

  test('request.accepted is always the first event for a request', async () => {
    const t = openTransport();
    t.send(JSON.stringify({ id: 'first', argv: ['definitely-not-a-command'] }));
    const events = await t.close();
    const mine = events.filter((e) => e.requestId === 'first');
    // Even a request that fails immediately is acknowledged first.
    expect(mine[0]!.event).toBe('request.accepted');
    expect(mine[0]!.seq).toBe(1);
  });

  test('refuses to start a nested transport', async () => {
    const t = openTransport();
    t.send(JSON.stringify({ id: 'nested', argv: ['request', '--stdin'] }));
    const events = await t.close();

    const terminal = events.filter((e) => e.requestId === 'nested').at(-1)!;
    expect(terminal.event).toBe('request.error');
    expect(String((terminal.data as { message: string }).message)).toContain('transport');
  });

  test('every emitted line is a valid event object', async () => {
    const t = openTransport();
    t.send(JSON.stringify({ id: 'shape', argv: ['doctor'] }));
    const events = await t.close();

    for (const e of events) {
      expect(e.v).toBe(1);
      expect(typeof e.seq).toBe('number');
      expect(typeof e.ts).toBe('string');
      expect(typeof e.event).toBe('string');
    }
  });
});
