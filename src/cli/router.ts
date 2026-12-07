import type { FlagSpecs } from './args.ts';
import { renderFlagHelp } from './args.ts';
import { Output, parseFormat, type Format } from './output.ts';
import { LaimaError } from '../contracts/errors.ts';

export interface CommandContext {
  argv: string[];
  out: Output;
  format: Format;
  nonInteractive: boolean;
  yes: boolean;
  signal: AbortSignal;
}

export interface CommandDef {
  name: string;
  summary: string;
  flags?: FlagSpecs;
  run(this: CommandDef, ctx: CommandContext): Promise<void>;
}

/** Global flags are stripped before a command sees its own argv. */
export const GLOBAL_FLAGS: FlagSpecs = {
  format: { type: 'string', describe: 'Output format: text | json | jsonl', default: 'text', placeholder: 'fmt' },
  'non-interactive': { type: 'boolean', describe: 'Never prompt; a missing approval becomes an error instead', default: false },
  yes: { type: 'boolean', describe: 'Approve an already-displayed install plan. Never implies trusting code or a licence.', default: false },
  help: { type: 'boolean', describe: 'Show help for this command', default: false, alias: 'h' },
  version: { type: 'boolean', describe: 'Print the laima version', default: false },
};

export class Router {
  private readonly commands = new Map<string, CommandDef>();

  register(...defs: CommandDef[]): this {
    for (const def of defs) this.commands.set(def.name, def);
    return this;
  }

  list(): CommandDef[] {
    return [...this.commands.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  /**
   * Resolves the longest matching command name, so `project create` wins over
   * a hypothetical `project`. Returns the command and its remaining argv.
   */
  resolve(argv: string[]): { command: CommandDef; rest: string[] } | null {
    for (let take = Math.min(3, argv.length); take >= 1; take--) {
      const name = argv.slice(0, take).join(' ');
      const command = this.commands.get(name);
      if (command) return { command, rest: argv.slice(take) };
    }
    return null;
  }

  helpText(command?: CommandDef): string {
    if (command) {
      return [
        `laima ${command.name} — ${command.summary}`,
        '',
        'Flags:',
        renderFlagHelp(command.flags ?? {}),
        '',
        'Global flags:',
        renderFlagHelp(GLOBAL_FLAGS),
      ].join('\n');
    }
    const groups = new Map<string, CommandDef[]>();
    for (const c of this.list()) {
      const group = c.name.split(' ')[0]!;
      groups.set(group, [...(groups.get(group) ?? []), c]);
    }
    const lines = ['laima — local-first, filesystem-native multimodal automation', '', 'Commands:'];
    for (const [group, cmds] of [...groups.entries()].sort()) {
      lines.push(`  ${group}`);
      for (const c of cmds) lines.push(`    ${c.name.padEnd(24)}${c.summary}`);
    }
    lines.push('', 'Global flags:', renderFlagHelp(GLOBAL_FLAGS));
    lines.push('', 'Exit codes: 0 ok, 2 bad arguments, 3 unavailable, 4 approval required,');
    lines.push('            5 install failed, 6 execution failed, 7 conflict, 8 I/O, 130 cancelled.');
    return lines.join('\n');
  }
}

/**
 * Splits global flags out of argv. Global flags may appear anywhere, which is
 * what users actually type, and the command never has to know about them.
 */
export function extractGlobals(argv: string[]): {
  rest: string[]; format: Format; nonInteractive: boolean; yes: boolean; help: boolean; version: boolean;
} {
  const rest: string[] = [];
  let format: Format = 'text';
  let nonInteractive = false;
  let yes = false;
  let help = false;
  let version = false;

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === '--format' || token.startsWith('--format=')) {
      const value = token.includes('=') ? token.split('=').slice(1).join('=') : argv[++i];
      format = parseFormat(value);
      continue;
    }
    if (token === '--non-interactive') { nonInteractive = true; continue; }
    if (token === '--yes') { yes = true; continue; }
    if (token === '--help' || token === '-h') { help = true; continue; }
    if (token === '--version' || token === '-V') { version = true; continue; }
    rest.push(token);
  }
  return { rest, format, nonInteractive, yes, help, version };
}

/**
 * C03: in non-interactive mode a missing approval is an actionable ERROR. The
 * terminal may prompt ONLY when stdin is a real TTY.
 */
export function requireApproval(ctx: CommandContext, what: string): void {
  if (ctx.yes) return;
  if (ctx.nonInteractive || !process.stdin.isTTY) {
    throw new LaimaError('E_APPROVAL_REQUIRED', `${what} needs explicit approval`, {
      hint: 'Re-run with --yes after reviewing the plan. Non-interactive mode never assumes consent.',
    });
  }
  throw new LaimaError('E_APPROVAL_REQUIRED', `${what} needs explicit approval`, {
    hint: 'Re-run with --yes.',
  });
}
