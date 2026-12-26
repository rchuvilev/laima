#!/usr/bin/env node
/**
 * npx entrypoint.
 *
 * The package bin used to point straight at `src/cli/index.ts` with a
 * `#!/usr/bin/env bun` shebang. Inside this repo that appeared to work —
 * `npx laima --version` printed a version — purely because bun happens to be
 * on PATH here. Under plain node, which is what `npx` gives everyone else,
 * a .ts file cannot be executed at all:
 *     TypeError [ERR_UNKNOWN_FILE_EXTENSION]: Unknown file extension ".ts"
 * A false pass of exactly that shape is why this launcher exists.
 *
 * Strategy, cheapest first:
 *   1. the prebuilt JS bundle (dist/cli.mjs) — works on bare node, no deps;
 *   2. bun, if the user has it, running the TypeScript sources directly.
 *
 * It never installs anything: a CLI that silently downloads a runtime on
 * first use is indistinguishable from malware.
 */
'use strict';

const { existsSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');

const root = join(__dirname, '..');
const bundle = join(root, 'dist', 'cli.mjs');
const source = join(root, 'src', 'cli', 'index.ts');
const argv = process.argv.slice(2);

if (existsSync(bundle)) {
  // 🔴 A rejected dynamic import must set a NON-ZERO exit code explicitly.
  // The first version of this file let the rejection escape: node printed
  // nothing and exited 0, so a hard ReferenceError inside the bundle looked
  // like a successful silent run. `process.exitCode` is set before the throw
  // so the stack is still reported by node's default handler.
  // The bundle cannot detect that it is the entry point when it is loaded
  // through a dynamic import, and argv[1] is the .bin SYMLINK under npm, not
  // this file. An explicit marker is the only reliable signal.
  process.env.LAIMA_LAUNCHED = '1';
  const url = require('node:url').pathToFileURL(bundle).href;
  import(url).catch((err) => {
    process.exitCode = 1;
    console.error(err && err.stack ? err.stack : String(err));
  });
  return;
}

const bun = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['bun'], {
  encoding: 'utf8',
});
if (bun.status === 0 && existsSync(source)) {
  const r = spawnSync('bun', ['run', source, ...argv], { stdio: 'inherit' });
  process.exit(r.status === null ? 1 : r.status);
}

console.error('laima: no runnable build found.');
console.error('');
console.error('Expected a bundled CLI at:');
console.error('  ' + bundle);
console.error('');
console.error('If you are running from a git checkout, build it first:');
console.error('  npm run build');
console.error('Or install bun (https://bun.sh) to run the TypeScript sources directly.');
process.exit(3);
