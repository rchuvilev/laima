#!/usr/bin/env node
/**
 * npx entry point.
 *
 * laima's domain code runs on Bun — `Bun.spawn`, `Bun.which`, `Bun.file` and
 * TypeScript executed directly without a build step. This launcher exists only
 * so `npx laima` reaches it, and so a machine without Bun gets a sentence that
 * says what to do instead of `env: bun: No such file or directory`.
 *
 * It is deliberately plain Node with no dependencies: it must run before we
 * know anything about the environment.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = join(ROOT, 'src/cli/index.ts');

/** PATH lookup, so the error can name the directories actually searched. */
function findBun() {
  const name = process.platform === 'win32' ? 'bun.exe' : 'bun';
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

const bun = findBun();
if (!bun) {
  process.stderr.write(
    'laima needs the Bun runtime, and "bun" is not on PATH.\n\n'
    + '  curl -fsSL https://bun.sh/install | bash\n'
    + '  (or: brew install oven-sh/bun/bun  ·  npm i -g bun)\n\n'
    + 'Bun is a hard requirement, not a preference: laima runs TypeScript directly\n'
    + 'and uses Bun\'s process and filesystem APIs. See https://bun.sh/\n',
  );
  // 3 = unavailable/incompatible, the same code the CLI uses for a missing engine.
  process.exit(3);
}

if (!existsSync(ENTRY)) {
  process.stderr.write(`laima is installed but its entry point is missing: ${ENTRY}\n`);
  process.exit(8); // I/O failure
}

// `stdio: inherit` keeps the contract intact: one envelope on stdout, events on
// stdout in jsonl mode, diagnostics on stderr, and a real TTY when there is one.
const result = spawnSync(bun, ['run', ENTRY, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: process.env,
});

if (result.error) {
  process.stderr.write(`laima could not start Bun: ${result.error.message}\n`);
  process.exit(3);
}
// A signalled child reports no exit code; 130 is the CLI's own "cancelled".
process.exit(result.status ?? (result.signal ? 130 : 1));
