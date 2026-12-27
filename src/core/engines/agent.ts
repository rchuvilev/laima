import { join, basename, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runtimeVersion, file as readFileAt, write as writeFile, which as whichBin } from '../runtime-compat.ts';
import type { Adapter, ExecuteContext, PrepareResult } from './adapter.ts';
import { registerAdapter } from './adapter.ts';
import { ensureDir } from '../fsx.ts';
import { runProcess } from '../process/spawn.ts';
import { LaimaError } from '../../contracts/errors.ts';

/**
 * Coding-agent adapters: Claude Code (`claude`) and Codex (`codex`) used as
 * text-to-text models for a step.
 *
 * Three properties that are not negotiable here:
 *
 *  - **Fixed argv.** The document and the instructions go to the agent on
 *    STDIN. Nothing the user types is concatenated into a command string, and
 *    the flags below are a closed set chosen by this adapter, never supplied
 *    by recipe data.
 *  - **Least privilege.** Both agents are invoked with their file-touching and
 *    network tools disabled (`--disallowed-tools`) or read-only sandboxing
 *    (`--sandbox read-only`), because laima wants a text transformation, not
 *    an agent loose in the user's filesystem.
 *  - **Candidate, not verified.** These recipes send project content to a
 *    remote service under the user's own account and cost real money, so they
 *    are gated behind `--allow-candidate` and carry no fabricated quality or
 *    speed prior. Nothing here has been smoke-tested against a live account in
 *    this repository; probing a version is free, running inference is not.
 */

const AGENT_TIMEOUT_MS = 30 * 60 * 1000;

/**
 * Finds the skill for a modality pair, if one is shipped.
 *
 * A skill tells the agent what a GOOD artifact for that pair looks like —
 * "return only the transformed text", "nulls for fields the document does
 * not state". Without it an agent reliably wraps the answer in "Here is the
 * summary:", which a pipeline then writes to disk as part of the artifact.
 *
 * A missing skill is NOT an error: the pair simply runs unguided. Refusing
 * would make adding a modality pair require writing a skill first.
 */
async function resolveSkill(modalityId: string | undefined): Promise<string | null> {
  if (!modalityId) return null;
  // 🔴 WALK UP, do not count directories. From source the module sits at
  // src/core/engines/ (three levels down); in the published package the
  // bundle is dist/cli.mjs (one level). A fixed '../../..' resolved
  // correctly from a checkout and missed by one level from an npm install —
  // the skills shipped, the CLI silently found none, and an unguided agent
  // just answers slightly worse.
  const here = dirname(fileURLToPath(import.meta.url));
  const roots: string[] = [];
  let dir = here;
  for (let i = 0; i < 6; i++) { roots.push(dir); dir = dirname(dir); }
  roots.push(process.cwd());
  for (const root of roots) {
    const candidate = join(root, 'skills', modalityId, 'SKILL.md');
    if (await readFileAt(candidate).exists()) return candidate;
  }
  return null;
}

/** Strips the YAML front matter so the body can be prepended to a prompt. */
function skillBody(text: string): string {
  const m = /^---\r?\n[\s\S]*?\r?\n---\r?\n/.exec(text);
  return (m ? text.slice(m[0].length) : text).trim();
}

/** Tools Claude Code must not use when it is acting as a text transformer. */
/**
 * Tools Claude Code must not use when it is acting as a text transformer.
 *
 * 🔴 `Read` is deliberately ABSENT from this list. It is what makes
 * `@/path/to/file` work in a prompt, and that is the only way an agent can
 * reach a local image, PDF or audio file — `--file` wants a server-side
 * file_id, not a path. Writing, shelling out and network access stay blocked,
 * so the agent can look at the inputs laima selected and nothing else.
 */
const CLAUDE_DISALLOWED = 'Bash,Edit,Write,NotebookEdit,WebFetch,WebSearch';

interface AgentSpec {
  id: string;
  binary: string;
  title: string;
  versionArgs: string[];
  /** Fixed, adapter-chosen argv. `out` is an absolute path inside staging. */
  argv(bin: string, out: string, model: string | null, skill: string | null): string[];
  /**
   * True when the agent can load a skill from a FILE. Claude Code can
   * (`--append-system-prompt-file`); Codex has no equivalent flag, so its
   * skill is prepended to the prompt text instead. [Documented: claude
   * --help lists the flag; codex exec does not.]
   */
  acceptsSkillFile: boolean;
  /** Some agents write the answer themselves; others answer on stdout. */
  writesOutputItself: boolean;
}

const CLAUDE: AgentSpec = {
  id: 'claude-code',
  binary: 'claude',
  title: 'Claude Code',
  versionArgs: ['--version'],
  argv: (bin, _out, model, skill) => [
    bin,
    '--print',
    '--output-format', 'text',
    '--disallowed-tools', CLAUDE_DISALLOWED,
    ...(skill ? ['--append-system-prompt-file', skill] : []),
    ...(model ? ['--model', model] : []),
  ],
  writesOutputItself: false,
  acceptsSkillFile: true,
};

const CODEX: AgentSpec = {
  id: 'codex',
  binary: 'codex',
  title: 'Codex',
  versionArgs: ['--version'],
  argv: (bin, out, model, _skill) => [
    bin, 'exec',
    '--sandbox', 'read-only',
    '--skip-git-repo-check',
    '--color', 'never',
    ...(model ? ['--model', model] : []),
    '--output-last-message', out,
    '-',                       // read the prompt from stdin
  ],
  writesOutputItself: true,
  acceptsSkillFile: false,
};

function makeAgentAdapter(spec: AgentSpec): Adapter {
  return {
    id: spec.id,

    async probe() {
      const bin = whichBin(spec.binary);
      if (!bin) {
        return { available: false, version: null, reason: `${spec.binary} not found on PATH` };
      }
      const res = await runProcess({ argv: [bin, ...spec.versionArgs], timeoutMs: 20_000 }).catch(() => null);
      if (!res || res.code !== 0) {
        return { available: false, version: null, reason: `${spec.binary} is on PATH but did not answer ${spec.versionArgs.join(' ')}` };
      }
      const version = /(\d+\.\d+\.\d+)/.exec(res.stdout)?.[1] ?? null;
      return { available: true, version, reason: null };
    },

    async prepare(): Promise<PrepareResult> {
      const bin = whichBin(spec.binary);
      if (!bin) {
        return {
          ready: false,
          reason: `${spec.title} is not installed (${spec.binary} not on PATH)`,
          missingDependencies: [spec.binary],
        };
      }
      // Authentication is deliberately NOT probed: doing so would mean making
      // a billable call. An unauthenticated agent fails loudly at execute
      // time with its own message, which is more useful than a guess here.
      return { ready: true };
    },

    async execute(ctx: ExecuteContext): Promise<void> {
      const bin = whichBin(spec.binary);
      if (!bin) {
        throw new LaimaError('E_UNAVAILABLE', `${spec.title} is not installed`, {
          hint: `Install it and ensure "${spec.binary}" is on PATH. laima never installs engines implicitly.`,
        });
      }
      await ensureDir(ctx.stagingDir);

      const model = typeof ctx.parameters.model === 'string' && ctx.parameters.model.trim().length > 0
        ? ctx.parameters.model.trim()
        : null;
      const instructions = (ctx.instructions ?? '').trim()
        || (typeof ctx.parameters.instructions === 'string' ? ctx.parameters.instructions.trim() : '')
        || 'Rewrite the document below. Reply with the result only.';

      const skillPath = await resolveSkill(ctx.recipe.modalityId);
      if (skillPath) {
        ctx.events.emit('log', { level: 'info', message: `skill: ${ctx.recipe.modalityId}` });
      }

      ctx.events.emit('inference.started', { recipeId: ctx.recipe.id, files: ctx.files.length, engine: spec.id });
      ctx.events.emit('log', {
        level: 'warn',
        message: `${spec.title} runs under your own account and may incur cost; project content is sent to its provider.`,
      });

      // batch = one output per input; context/aggregate = one output for all.
      const groups = ctx.mode === 'batch'
        ? ctx.files.map((f) => ({ name: `${basename(f.relativePath, extname(f.relativePath))}.md`, files: [f] }))
        : [{ name: 'result.md', files: ctx.files }];

      let done = 0;
      for (const group of groups) {
        ctx.signal.throwIfAborted();
        const out = join(ctx.stagingDir, group.name);

        const documents: string[] = [];
        for (const file of group.files) {
          documents.push(`<document path="${file.relativePath}">\n${await readFileAt(file.absolutePath).text()}\n</document>`);
        }
        // Codex has no flag for a skill file, so its skill rides in the
        // prompt. Claude gets the file, which keeps the instruction and the
        // document separable in its context.
        const preamble = skillPath && !spec.acceptsSkillFile
          ? `${skillBody(await readFileAt(skillPath).text())}\n\n---\n\n`
          : '';
        const prompt = `${preamble}${instructions}\n\n${documents.join('\n\n')}`;

        const result = await runProcess({
          argv: spec.argv(bin, out, model, spec.acceptsSkillFile ? skillPath : null),
          cwd: ctx.stagingDir,
          stdin: prompt,
          signal: ctx.signal,
          timeoutMs: AGENT_TIMEOUT_MS,
          onStderr: (chunk) => {
            const text = chunk.trim();
            if (text.length > 0) ctx.events.emit('log', { level: 'info', message: text.slice(0, 2000) });
          },
        });

        if (result.cancelled) throw new LaimaError('E_CANCELLED', `${spec.title} run cancelled`);
        if (result.timedOut) {
          throw new LaimaError('E_EXECUTION_FAILED', `${spec.title} timed out`, { retryable: true });
        }
        if (result.code !== 0) {
          throw new LaimaError('E_EXECUTION_FAILED', `${spec.title} exited ${result.code}`, {
            hint: lastLines(result.stderr, 8) || `Check that "${spec.binary}" is authenticated.`,
            details: { exitCode: result.code, engine: spec.id },
          });
        }

        if (!spec.writesOutputItself) {
          const answer = result.stdout.trim();
          if (answer.length === 0) {
            // Exit 0 with no answer is a failure, not an empty success.
            throw new LaimaError('E_OUTPUT_MISSING', `${spec.title} exited 0 but produced no text`, {
              hint: lastLines(result.stderr, 8) || 'The agent returned an empty response.',
            });
          }
          await writeFile(out, `${answer}\n`);
        } else if (!(await readFileAt(out).exists())) {
          throw new LaimaError('E_OUTPUT_MISSING', `${spec.title} exited 0 but wrote no output file`, {
            hint: lastLines(result.stderr, 8) || `Expected ${spec.title} to write ${group.name}.`,
          });
        }

        done += 1;
        ctx.events.progress('documents', done, groups.length);
      }
    },
  };
}

export const claudeCodeAdapter = makeAgentAdapter(CLAUDE);
export const codexAdapter = makeAgentAdapter(CODEX);

function lastLines(text: string, count: number): string {
  return text.trim().split('\n').slice(-count).join('\n');
}

registerAdapter(claudeCodeAdapter);
registerAdapter(codexAdapter);
