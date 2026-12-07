import { describe, expect, test } from 'bun:test';
import { platformBinaryName, neuCandidates } from '../../src/cli/commands/ui.ts';

/**
 * `laima ui` resolves two things before it can do anything: which Neutralino
 * binary this machine needs, and where the `neu` tool was installed. Both have
 * been wrong once already — the second one because npm hoists an optional
 * dependency to the TOP-LEVEL node_modules rather than nesting it under the
 * package that declared it.
 */

describe('platform binary selection', () => {
  test('maps the platforms Neutralino actually ships', () => {
    expect(platformBinaryName('darwin', 'arm64')).toBe('neutralino-mac_arm64');
    expect(platformBinaryName('darwin', 'x64')).toBe('neutralino-mac_x64');
    expect(platformBinaryName('linux', 'x64')).toBe('neutralino-linux_x64');
    expect(platformBinaryName('linux', 'arm64')).toBe('neutralino-linux_arm64');
    expect(platformBinaryName('win32', 'x64')).toBe('neutralino-win_x64.exe');
  });

  test('returns null for a platform with no build, rather than guessing one', () => {
    // A guessed filename would turn "we do not ship this" into a confusing
    // "file not found" after a 16 MB download.
    expect(platformBinaryName('freebsd', 'x64')).toBeNull();
    expect(platformBinaryName('win32', 'arm64')).toBeNull();
    expect(platformBinaryName('darwin', 'ia32')).toBeNull();
  });

  test('this machine is covered, so the GUI tests above are meaningful', () => {
    expect(platformBinaryName(process.platform, process.arch)).not.toBeNull();
  });
});

describe('neu lookup', () => {
  const root = '/tmp/app/node_modules/laima';

  test('looks beside the package first, then every parent', () => {
    const candidates = neuCandidates(root);
    expect(candidates[0]).toBe('/tmp/app/node_modules/laima/node_modules/.bin/neu');
    // The hoisted location a plain `npm i laima` actually produces.
    expect(candidates).toContain('/tmp/app/node_modules/.bin/neu');
    expect(candidates).toContain('/tmp/app/node_modules/node_modules/.bin/neu');
  });

  test('walks all the way to the filesystem root and terminates', () => {
    const candidates = neuCandidates(root);
    expect(candidates.at(-1)).toBe('/node_modules/.bin/neu');
    expect(candidates.length).toBeLessThan(64);
  });

  test('ordering is nearest-first, so a local install wins over a global one', () => {
    const candidates = neuCandidates(root);
    const local = candidates.indexOf('/tmp/app/node_modules/laima/node_modules/.bin/neu');
    const hoisted = candidates.indexOf('/tmp/app/node_modules/.bin/neu');
    expect(local).toBeLessThan(hoisted);
  });

  test('a root path does not loop forever', () => {
    expect(neuCandidates('/')).toEqual(['/node_modules/.bin/neu']);
  });
});
