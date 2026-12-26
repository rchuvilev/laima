import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CommandDef, CommandContext } from '../router.ts';
import { requireApproval } from '../router.ts';
import { parseArgs, bool } from '../args.ts';
import { runProcess } from '../../core/process/spawn.ts';
import { LaimaError } from '../../contracts/errors.ts';

/**
 * `laima ui` — launch the packaged GUI.
 *
 * The GUI is a Neutralino WebView whose platform binary is ~16 MB. Vendoring
 * seven of them in an npm package would make every CLI user download the six
 * they cannot run, so the binary is fetched on FIRST USE and only with
 * explicit consent, which is the same rule the specification applies to engine
 * and model downloads (C03, M07): no silent download, ever.
 *
 * This command starts a process. It contains no GUI logic — the window talks
 * to the CLI through `laima request`, exactly as it does in development.
 */

/** Repository/package root: this file is src/cli/commands/ui.ts. */
// `import.meta.dir` is Bun-only: under node the bundle crashed at IMPORT time
// with ERR_INVALID_ARG_TYPE before any argument was parsed, so even
// `--version` failed. import.meta.url works on both runtimes.
const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** Neutralino's own naming, as produced by `neu update` into bin/. */
const BINARIES: Record<string, string> = {
  'darwin:arm64': 'neutralino-mac_arm64',
  'darwin:x64': 'neutralino-mac_x64',
  'linux:arm64': 'neutralino-linux_arm64',
  'linux:arm': 'neutralino-linux_armhf',
  'linux:x64': 'neutralino-linux_x64',
  'win32:x64': 'neutralino-win_x64.exe',
};

export function platformBinaryName(platform: string, arch: string): string | null {
  return BINARIES[`${platform}:${arch}`] ?? null;
}

/**
 * Candidate locations for the `neu` binary, nearest first.
 *
 * A package manager may hoist an optional dependency to the TOP-LEVEL
 * `node_modules/.bin` rather than nesting it under this package, so looking
 * only beside ourselves finds nothing in a normal `npm i laima`. This walks up
 * the directory chain the way Node's own resolution does, then falls back to
 * PATH for a global install.
 */
export function neuCandidates(appRoot: string): string[] {
  const out: string[] = [];
  let dir = appRoot;
  for (;;) {
    out.push(join(dir, 'node_modules/.bin/neu'));
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return out;
}

async function findNeu(): Promise<string | null> {
  for (const candidate of neuCandidates(APP_ROOT)) {
    if (await Bun.file(candidate).exists()) return candidate;
  }
  return Bun.which('neu');
}

export const uiCommand: CommandDef = {
  name: 'ui',
  summary: 'Launch the graphical interface (downloads the WebView runtime once, with consent)',
  flags: {
    'install-only': {
      type: 'boolean',
      describe: 'Fetch the WebView runtime and exit without opening a window',
      default: false,
    },
  },
  async run(ctx: CommandContext) {
    const args = parseArgs(ctx.argv, this.flags!);

    const binaryName = platformBinaryName(process.platform, process.arch);
    if (!binaryName) {
      throw new LaimaError('E_INCOMPATIBLE', `no Neutralino build exists for ${process.platform}/${process.arch}`, {
        hint: 'The CLI works everywhere Bun does; only the GUI is limited to the platforms Neutralino ships.',
        details: { platform: process.platform, arch: process.arch, supported: Object.keys(BINARIES) },
      });
    }

    const binary = join(APP_ROOT, 'bin', binaryName);
    const bundle = join(APP_ROOT, 'ui/js/app.js');

    if (!(await Bun.file(bundle).exists())) {
      throw new LaimaError('E_UNAVAILABLE', 'the GUI bundle is missing', {
        hint: `Expected ${bundle}. In a checkout, run \`npm run build:ui\`. In an installed package this means the published tarball was incomplete — please report it.`,
      });
    }

    if (!(await Bun.file(binary).exists())) {
      await installRuntime(ctx, binaryName);
    }

    if (bool(args, 'install-only')) {
      ctx.out.result('ui', { installed: true, binary }, {
        text: () => `WebView runtime ready: ${binary}`,
      });
      return;
    }

    ctx.out.diag(`Opening the laima window (${binaryName})…`);

    // `--load-dir-res` serves ui/ from disk rather than a packed bundle, which
    // is what lets the published package ship plain files.
    const result = await runProcess({
      argv: [binary, '--load-dir-res', `--path=${APP_ROOT}`],
      cwd: APP_ROOT,
      signal: ctx.signal,
      // A window stays open as long as the user wants it.
      timeoutMs: 0,
      env: {
        // The GUI spawns the CLI itself. Telling it exactly which one removes
        // the guesswork — and makes `npx laima ui` drive the same build the
        // user just invoked, not whatever is on PATH.
        LAIMA_CLI: `${process.execPath} run ${join(APP_ROOT, 'src/cli/index.ts')}`,
      },
    });

    if (result.cancelled) throw new LaimaError('E_CANCELLED', 'the GUI was cancelled');
    if (result.code !== 0) {
      throw new LaimaError('E_EXECUTION_FAILED', `the GUI exited with code ${result.code}`, {
        hint: result.stderr.trim().split('\n').slice(-5).join('\n') || 'No output on stderr.',
      });
    }

    ctx.out.result('ui', { exited: true }, { text: () => 'The laima window was closed.' });
  },
};

/**
 * Fetches the WebView runtime through Neutralino's own CLI, under consent.
 *
 * Delegating to `neu update` rather than downloading from a URL we picked is
 * deliberate: binding an exact URL, revision and digest is what M07 requires of
 * an install plan, and laima has verified none for these binaries. Using the
 * upstream tool is honest about who is vouching for the bytes.
 */
async function installRuntime(ctx: CommandContext, binaryName: string): Promise<void> {
  const neu = await findNeu();
  if (!neu) {
    throw new LaimaError('E_UNAVAILABLE', 'the GUI needs @neutralinojs/neu, which is not installed', {
      hint: 'It is an optional dependency, so it may have been skipped. Install it with `npm i @neutralinojs/neu`, or just use the CLI, which needs nothing extra.',
    });
  }

  ctx.out.diag([
    'The GUI needs the Neutralino WebView runtime, which is not installed yet.',
    '',
    `  what      Neutralino binaries (~16 MB), including ${binaryName}`,
    '  from      github.com/neutralinojs/neutralinojs releases, via @neutralinojs/neu',
    `  into      ${join(APP_ROOT, 'bin')}`,
    '  licence   MIT',
    '',
    'laima has NOT verified a digest for these binaries; the upstream tool fetches them.',
  ].join('\n'));

  // Throws E_APPROVAL_REQUIRED unless --yes. A download is never implied.
  requireApproval(ctx, 'downloading the Neutralino WebView runtime');

  ctx.out.event({
    v: 1, seq: 1, ts: new Date().toISOString(), event: 'install.started',
    data: { component: 'neutralino-runtime', binary: binaryName },
  });

  const result = await runProcess({
    argv: [neu, 'update'],
    cwd: APP_ROOT,
    signal: ctx.signal,
    timeoutMs: 10 * 60 * 1000,
    onStderr: (chunk: string) => { ctx.out.diag(chunk.trimEnd()); },
  });

  if (result.code !== 0) {
    ctx.out.event({
      v: 1, seq: 2, ts: new Date().toISOString(), event: 'install.failed',
      data: { component: 'neutralino-runtime', exitCode: result.code },
    });
    throw new LaimaError('E_INSTALL_FAILED', `neu update exited ${result.code}`, {
      hint: result.stderr.trim().split('\n').slice(-5).join('\n') || 'No output on stderr.',
      retryable: true,
    });
  }

  // Success is proven by the file existing, not by the exit code.
  const binary = join(APP_ROOT, 'bin', binaryName);
  if (!(await Bun.file(binary).exists())) {
    throw new LaimaError('E_INSTALL_FAILED', `neu update reported success but ${binaryName} is not there`, {
      hint: `Expected ${binary}.`,
    });
  }

  ctx.out.event({
    v: 1, seq: 3, ts: new Date().toISOString(), event: 'install.completed',
    data: { component: 'neutralino-runtime', binary },
  });
}
