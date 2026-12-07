/**
 * Minimal, dependency-free glob matcher for include/exclude patterns.
 *
 * Supported: `*` (no separator), `**` (any depth, including zero segments),
 * `?` (single non-separator char), `{a,b}` alternation, character classes
 * `[abc]`, and a trailing `/` meaning "directory and everything under it".
 * Patterns always match against POSIX-style relative paths.
 *
 * Deliberately NOT supported: extglob, negation inside the pattern (use
 * `exclude`), and brace nesting. Unsupported syntax matches literally rather
 * than silently matching everything.
 */

export function globToRegExp(pattern: string): RegExp {
  let p = pattern.replace(/\\/g, '/');
  if (p.endsWith('/')) p = `${p}**`;

  let out = '^';
  let i = 0;
  while (i < p.length) {
    const ch = p[i]!;
    if (ch === '*') {
      const isDouble = p[i + 1] === '*';
      if (isDouble) {
        // `**/` consumes zero or more leading segments; a trailing `**` matches the rest.
        if (p[i + 2] === '/') { out += '(?:[^/]*\\/)*'; i += 3; }
        else { out += '.*'; i += 2; }
      } else {
        out += '[^/]*';
        i += 1;
      }
      continue;
    }
    if (ch === '?') { out += '[^/]'; i += 1; continue; }
    if (ch === '{') {
      const close = p.indexOf('}', i);
      if (close === -1) { out += '\\{'; i += 1; continue; }
      const alts = p.slice(i + 1, close).split(',').map(escapeLiteral);
      out += `(?:${alts.join('|')})`;
      i = close + 1;
      continue;
    }
    if (ch === '[') {
      const close = p.indexOf(']', i + 1);
      if (close === -1) { out += '\\['; i += 1; continue; }
      let body = p.slice(i + 1, close);
      if (body.startsWith('!')) body = `^${body.slice(1)}`;
      out += `[${body}]`;
      i = close + 1;
      continue;
    }
    out += escapeChar(ch);
    i += 1;
  }
  out += '$';
  return new RegExp(out);
}

function escapeChar(ch: string): string {
  return /[.+^${}()|[\]\\]/.test(ch) ? `\\${ch}` : ch;
}

function escapeLiteral(s: string): string {
  return s.split('').map(escapeChar).join('');
}

const cache = new Map<string, RegExp>();

export function matchesGlob(relPath: string, pattern: string): boolean {
  let re = cache.get(pattern);
  if (!re) { re = globToRegExp(pattern); cache.set(pattern, re); }
  return re.test(relPath.replace(/\\/g, '/'));
}

/**
 * include: empty means "everything". exclude always wins over include.
 */
export function selects(relPath: string, include: string[], exclude: string[]): boolean {
  const norm = relPath.replace(/\\/g, '/');
  if (exclude.some((p) => matchesGlob(norm, p))) return false;
  if (include.length === 0) return true;
  return include.some((p) => matchesGlob(norm, p));
}
