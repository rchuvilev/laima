#!/usr/bin/env bun
import { Router, extractGlobals, type CommandContext } from './router.ts';
import { Output } from './output.ts';
// Populate the adapter registry before any command reads it.
import '../core/engines/registry.ts';
import { runtimeVersion } from '../core/runtime-compat.ts';
import { LaimaError, toLaimaError, exitCodeFor } from '../contracts/errors.ts';
import { EXIT } from '../contracts/types.ts';

import {
  projectCreate, projectInspect, projectValidate, projectRename, projectDuplicate,
  projectMigrate, projectRecover,
  stepList, stepAdd, stepRemove, stepMove, stepDuplicate, stepUpdate, stepEnable, stepDisable,
} from './commands/project.ts';
import {
  taskList, taskInspect, recipeList, recipeInspect, engineList, engineDetect,
  modalityList, modelRecommend, modelList, modelPlanInstall,
} from './commands/catalog.ts';
import {
  runCommand, runStatus, runHistory, artifactList, contextScan, systemInfo, doctor, inferCommand,
} from './commands/run.ts';
import { makeRequestCommand } from './commands/request.ts';
import { uiCommand } from './commands/ui.ts';

// 🔴 Kept in step with package.json BY A TEST, not by discipline: the
// published 1.0.0 reported "laima 0.1.0" because this constant was never
// touched, and a version string that lies is worse than none when someone
// is reporting a bug.
export const VERSION = '1.0.1';

export function buildRouter(): Router {
  return new Router().register(
    projectCreate, projectInspect, projectValidate, projectRename, projectDuplicate,
    projectMigrate, projectRecover,
    stepList, stepAdd, stepRemove, stepMove, stepDuplicate, stepUpdate, stepEnable, stepDisable,
    taskList, taskInspect, recipeList, recipeInspect, engineList, engineDetect,
    modalityList, modelRecommend, modelList, modelPlanInstall,
    runCommand, runStatus, runHistory, artifactList, contextScan, systemInfo, doctor, inferCommand,
    // The GUI transport dispatches through this same router, so it is built
    // from the same factory rather than holding a second command table.
    makeRequestCommand(buildRouter, VERSION),
    uiCommand,
  );
}

export interface MainOptions {
  stdout?: (s: string) => void;
  stderr?: (s: string) => void;
  signal?: AbortSignal;
}

/** Returns the process exit code. Never calls process.exit itself, so it is testable. */
export async function main(argv: string[], opts: MainOptions = {}): Promise<number> {
  const router = buildRouter();

  // Global parsing can itself fail (e.g. `--format yaml`). That failure must
  // still be reported through the normal envelope and exit-code path, so it is
  // parsed before anything else and reported with a default text Output.
  let globals: ReturnType<typeof extractGlobals>;
  try {
    globals = extractGlobals(argv);
  } catch (err) {
    const laimaErr = toLaimaError(err);
    new Output('text', opts.stdout, opts.stderr).error('global', laimaErr.toStructured());
    return exitCodeFor(laimaErr);
  }

  const out = new Output(globals.format, opts.stdout, opts.stderr);

  if (globals.version) {
    out.result('version', { version: VERSION, runtime: runtimeVersion() }, { text: () => `laima ${VERSION} (${runtimeVersion()})` });
    return EXIT.SUCCESS;
  }

  if (globals.rest.length === 0) {
    out.info(router.helpText());
    return globals.help ? EXIT.SUCCESS : EXIT.INVALID_ARGUMENTS;
  }

  const resolved = router.resolve(globals.rest);
  if (!resolved) {
    const err = new LaimaError('E_INVALID_ARGUMENT', `unknown command "${globals.rest.join(' ')}"`, {
      hint: 'Run `laima --help` for the command list.',
    });
    out.error('unknown', err.toStructured());
    if (!out.isMachine) out.diag(router.helpText());
    return err.exitCode;
  }

  if (globals.help) {
    out.info(router.helpText(resolved.command));
    return EXIT.SUCCESS;
  }

  const controller = new AbortController();
  const onSignal = (): void => { controller.abort(); };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  if (opts.signal) {
    if (opts.signal.aborted) controller.abort();
    else opts.signal.addEventListener('abort', onSignal, { once: true });
  }

  const ctx: CommandContext = {
    argv: resolved.rest,
    out,
    format: globals.format,
    nonInteractive: globals.nonInteractive,
    yes: globals.yes,
    signal: controller.signal,
  };

  try {
    await resolved.command.run(ctx);
    return EXIT.SUCCESS;
  } catch (err) {
    const laimaErr = toLaimaError(err);
    out.error(resolved.command.name, laimaErr.toStructured());
    return exitCodeFor(laimaErr);
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
}

/**
 * 🔴 `import.meta.main` is FALSE when the bundle is loaded by a dynamic
 * import from the npx launcher, so gating on it alone made `npx laima
 * --version` print NOTHING and exit 0 — a silent success indistinguishable
 * from a working CLI.
 *
 * Matching `process.argv[1]` against the file name was the obvious fix and
 * it is WRONG: npm installs the bin as a symlink (`node_modules/.bin/laima`),
 * so argv[1] is the link path and the pattern missed. The launcher therefore
 * sets LAIMA_LAUNCHED and the entry condition trusts that, with argv[1] kept
 * only for a direct `node dist/cli.mjs` invocation.
 */
function isEntryPoint(): boolean {
  if (import.meta.main) return true;
  if (process.env.LAIMA_LAUNCHED === '1') return true;
  return /[\\/]dist[\\/]cli\.mjs$/.test(process.argv[1] ?? '');
}

if (isEntryPoint()) {
  process.exitCode = await main(process.argv.slice(2));
}
