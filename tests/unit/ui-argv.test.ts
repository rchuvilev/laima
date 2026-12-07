import { describe, expect, test } from 'bun:test';
import { shellQuotePosix, shellJoin, displayCommand, cmd } from '../../src/ui/shared/cli/argv.ts';

/**
 * The GUI shows a copyable shell command (U07) and quotes the launcher path for
 * `os.spawnProcess`, which takes a command string. Everything below is the
 * reason the spec says "JSON.stringify is not shell escaping".
 *
 * These are pure functions with no DOM dependency, which is why they can be
 * tested here alongside the CLI rather than needing a browser.
 */

describe('POSIX shell quoting', () => {
  test('leaves genuinely safe tokens alone', () => {
    for (const safe of ['laima', 'run', '--project', '/tmp/demo', 'a.b-c_d', '1.0.0', 'a,b', 'x=y', 'a@b', 'p%s', '+', ':']) {
      expect(shellQuotePosix(safe), safe).toBe(safe);
    }
  });

  test('quotes the empty string rather than vanishing it', () => {
    // An unquoted empty token would silently disappear from the command.
    expect(shellQuotePosix('')).toBe("''");
  });

  test('neutralises every shell metacharacter', () => {
    const payloads = [
      '; rm -rf /',
      '$(id)',
      '`id`',
      'a && b',
      'a || b',
      'a | b',
      'a > out',
      'a < in',
      '$HOME',
      '${HOME}',
      'a\nb',
      'a\tb',
      'a b',
      '*',
      '?',
      '~',
      '!',
      '#comment',
      '\\',
      '"double"',
    ];
    for (const payload of payloads) {
      const quoted = shellQuotePosix(payload);
      expect(quoted.startsWith("'"), payload).toBe(true);
      expect(quoted.endsWith("'"), payload).toBe(true);
      // Inside single quotes POSIX gives no expansion of any kind, so the only
      // character that needs handling is the single quote itself.
      expect(stripOuterQuotes(quoted), payload).toBe(payload);
    }
  });

  test('handles embedded single quotes, the one case single-quoting cannot nest', () => {
    expect(shellQuotePosix("it's")).toBe(`'it'\\''s'`);
    expect(shellQuotePosix("'")).toBe(`''\\'''`);
    expect(shellQuotePosix("a'b'c")).toBe(`'a'\\''b'\\''c'`);
  });

  test('a filename that looks like a flag stays one argument', () => {
    expect(shellJoin(['--project', '--not-a-flag; id'])).toBe(`--project '--not-a-flag; id'`);
  });

  test('displayCommand prefixes laima and quotes the rest', () => {
    expect(displayCommand(['run', '--project', '/tmp/my project']))
      .toBe("laima run --project '/tmp/my project'");
  });
});

describe('argv builders produce arrays, never strings', () => {
  test('every builder returns a string array', () => {
    const samples = [
      cmd.taskList(),
      cmd.doctor(),
      cmd.projectInspect('/tmp/p'),
      cmd.run('/tmp/p', { step: 's', allowScript: true }),
      cmd.contextScan({ input: '/tmp/p/src', recursive: true, include: ['**/*.txt'] }),
      cmd.stepUpdate('/tmp/p', 's', { mode: 'batch', include: ['a', 'b'] }),
    ];
    for (const argv of samples) {
      expect(Array.isArray(argv)).toBe(true);
      for (const token of argv) expect(typeof token).toBe('string');
    }
  });

  test('a malicious path stays exactly one argv element', () => {
    const argv = cmd.projectInspect('/tmp/$(id); rm -rf /');
    expect(argv).toEqual(['project', 'inspect', '--project', '/tmp/$(id); rm -rf /']);
  });

  test('empty optional flags are omitted entirely, not sent empty', () => {
    // `--name ''` would be a different request from not setting a name.
    expect(cmd.projectCreate({ project: '/tmp/p' })).toEqual(['project', 'create', '--project', '/tmp/p']);
    expect(cmd.stepUpdate('/tmp/p', 's', {})).toEqual(['step', 'update', '--project', '/tmp/p', '--id', 's']);
  });

  test('repeated flags repeat rather than joining with commas', () => {
    expect(cmd.contextScan({ input: '/x', include: ['a', 'b'] }))
      .toEqual(['context', 'scan', '--input', '/x', '--include', 'a', '--include', 'b']);
  });

  test('recursive is tri-state: set, explicitly unset, or untouched', () => {
    expect(cmd.stepUpdate('/p', 's', { recursive: true })).toContain('--recursive');
    expect(cmd.stepUpdate('/p', 's', { recursive: false })).toContain('--no-recursive');
    expect(cmd.stepUpdate('/p', 's', {}).join(' ')).not.toContain('recursive');
  });

  test('run flags map to the real CLI surface', () => {
    expect(cmd.run('/p', { outdated: true, dryRun: true, allowCandidate: true, allowScript: true }))
      .toEqual(['run', '--project', '/p', '--outdated', '--dry-run', '--allow-candidate', '--allow-script']);
  });
});

function stripOuterQuotes(quoted: string): string {
  return quoted.slice(1, -1).split(`'\\''`).join("'");
}
