import { LaimaError } from '../contracts/errors.ts';

/**
 * Dependency-free argument parser.
 *
 * Deliberately strict: an unknown flag is an ERROR, not something silently
 * ignored. A typo'd `--non-interactiv` that quietly turned into an interactive
 * prompt would be exactly the kind of failure C03 forbids.
 */

export type FlagType = 'string' | 'boolean' | 'number' | 'string[]';

export interface FlagSpec {
  type: FlagType;
  describe: string;
  alias?: string;
  default?: string | boolean | number | string[];
  required?: boolean;
  /** Shown in help as the value placeholder. */
  placeholder?: string;
}

export type FlagSpecs = Record<string, FlagSpec>;

export interface ParsedArgs {
  flags: Record<string, string | boolean | number | string[] | undefined>;
  positional: string[];
}

export function parseArgs(argv: string[], specs: FlagSpecs): ParsedArgs {
  const byAlias = new Map<string, string>();
  for (const [name, spec] of Object.entries(specs)) {
    if (spec.alias) byAlias.set(spec.alias, name);
  }

  const flags: Record<string, string | boolean | number | string[] | undefined> = {};
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;

    if (token === '--') { positional.push(...argv.slice(i + 1)); break; }

    if (!token.startsWith('-')) { positional.push(token); continue; }

    let name: string;
    let inlineValue: string | undefined;

    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      name = eq >= 0 ? token.slice(2, eq) : token.slice(2);
      if (eq >= 0) inlineValue = token.slice(eq + 1);
    } else {
      const short = token.slice(1);
      const resolved = byAlias.get(short);
      if (!resolved) {
        throw new LaimaError('E_INVALID_ARGUMENT', `unknown flag "-${short}"`, {
          hint: 'Run the command with --help to see the accepted flags.',
        });
      }
      name = resolved;
    }

    // `--no-foo` turns off a boolean flag.
    let negated = false;
    if (!(name in specs) && name.startsWith('no-')) {
      const positive = name.slice(3);
      if (positive in specs && specs[positive]!.type === 'boolean') { name = positive; negated = true; }
    }

    const spec = specs[name];
    if (!spec) {
      throw new LaimaError('E_INVALID_ARGUMENT', `unknown flag "--${name}"`, {
        hint: `Accepted flags: ${Object.keys(specs).map((f) => `--${f}`).join(', ')}`,
      });
    }

    if (spec.type === 'boolean') {
      if (inlineValue !== undefined) {
        flags[name] = inlineValue !== 'false' && inlineValue !== '0';
      } else {
        flags[name] = !negated;
      }
      continue;
    }

    const value = inlineValue ?? argv[++i];
    if (value === undefined) {
      throw new LaimaError('E_INVALID_ARGUMENT', `flag "--${name}" needs a value`, {
        hint: spec.describe,
      });
    }
    if (spec.type === 'number') {
      const n = Number(value);
      if (!Number.isFinite(n)) {
        throw new LaimaError('E_INVALID_ARGUMENT', `flag "--${name}" needs a number, got "${value}"`);
      }
      flags[name] = n;
    } else if (spec.type === 'string[]') {
      const current = (flags[name] as string[] | undefined) ?? [];
      // Repeatable AND comma-separated, so both styles work.
      flags[name] = [...current, ...value.split(',').map((s) => s.trim()).filter(Boolean)];
    } else {
      flags[name] = value;
    }
  }

  for (const [name, spec] of Object.entries(specs)) {
    if (flags[name] === undefined && spec.default !== undefined) flags[name] = spec.default;
    if (spec.required && flags[name] === undefined) {
      throw new LaimaError('E_INVALID_ARGUMENT', `flag "--${name}" is required`, { hint: spec.describe });
    }
  }

  return { flags, positional };
}

export function str(args: ParsedArgs, name: string): string | undefined {
  const v = args.flags[name];
  return typeof v === 'string' ? v : undefined;
}

export function requireStr(args: ParsedArgs, name: string): string {
  const v = str(args, name);
  if (v === undefined) throw new LaimaError('E_INVALID_ARGUMENT', `flag "--${name}" is required`);
  return v;
}

export function bool(args: ParsedArgs, name: string): boolean {
  return args.flags[name] === true;
}

export function num(args: ParsedArgs, name: string): number | undefined {
  const v = args.flags[name];
  return typeof v === 'number' ? v : undefined;
}

export function list(args: ParsedArgs, name: string): string[] {
  const v = args.flags[name];
  return Array.isArray(v) ? v : [];
}

export function renderFlagHelp(specs: FlagSpecs): string {
  const rows = Object.entries(specs).map(([name, spec]) => {
    const alias = spec.alias ? `-${spec.alias}, ` : '';
    const placeholder = spec.type === 'boolean' ? '' : ` <${spec.placeholder ?? spec.type.replace('[]', '...')}>`;
    const left = `  ${alias}--${name}${placeholder}`;
    const def = spec.default !== undefined ? ` (default: ${JSON.stringify(spec.default)})` : '';
    const req = spec.required ? ' [required]' : '';
    return [left, `${spec.describe}${def}${req}`] as const;
  });
  const width = Math.max(...rows.map((r) => r[0].length), 0);
  return rows.map(([left, right]) => `${left.padEnd(width + 2)}${right}`).join('\n');
}
