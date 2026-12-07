import { useState } from 'react';
import type { LaimaEvent } from '../../../contracts/types.ts';
import { displayCommand } from '../../shared/cli/argv.ts';

/**
 * U07 — the exact, safely quoted CLI equivalent of what the GUI just did, plus
 * the live event log.
 *
 * This panel is also the honesty check on the whole architecture: if an action
 * in the GUI cannot be shown here as a real command, the GUI has grown domain
 * logic of its own and the design has been violated.
 *
 * The displayed string is quoted for a POSIX shell by `shellJoin`. It is for
 * reading and copying — the GUI itself never sends a command string anywhere.
 */

const MAX_LOG = 500;

export function CliPanel({ lastArgv, events, diagnostics, onClear }: {
  lastArgv: string[] | null;
  events: LaimaEvent[];
  diagnostics: string[];
  onClear: () => void;
}): React.JSX.Element {
  const [copied, setCopied] = useState(false);
  const [tab, setTab] = useState<'events' | 'stderr'>('events');
  const command = lastArgv ? displayCommand(lastArgv) : '';
  const shown = events.slice(-MAX_LOG);

  return (
    <section className="cli-panel" aria-label="CLI command and log">
      <div className="cli-command">
        <code className="mono">{command || 'No command issued yet.'}</code>
        <button
          type="button"
          disabled={!command}
          onClick={() => {
            void navigator.clipboard.writeText(command).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }).catch(() => undefined);
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>

      <div className="cli-tabs" role="tablist" aria-label="Log streams">
        <button type="button" role="tab" aria-selected={tab === 'events'}
          className={tab === 'events' ? 'active' : ''} onClick={() => setTab('events')}>
          Events ({events.length})
        </button>
        <button type="button" role="tab" aria-selected={tab === 'stderr'}
          className={tab === 'stderr' ? 'active' : ''} onClick={() => setTab('stderr')}>
          Diagnostics ({diagnostics.length})
        </button>
        <button type="button" className="link" onClick={onClear}>Clear</button>
      </div>

      <div className="cli-log" role="log" aria-live="polite">
        {tab === 'events'
          ? (shown.length === 0
            ? <p className="hint">No events yet.</p>
            : shown.map((e, i) => <EventLine key={`${e.requestId ?? ''}-${e.seq}-${i}`} event={e} />))
          : (diagnostics.length === 0
            ? <p className="hint">Nothing on stderr.</p>
            : diagnostics.slice(-MAX_LOG).map((line, i) => (
              <div key={i} className="log-line mono">{line}</div>
            )))}
      </div>
    </section>
  );
}

function EventLine({ event }: { event: LaimaEvent }): React.JSX.Element {
  return (
    <div className={`log-line log-${event.event.split('.')[0]}`}>
      <span className="log-seq mono">{event.seq}</span>
      <span className="log-name mono">{event.event}</span>
      <span className="log-data mono">{summarise(event)}</span>
    </div>
  );
}

/**
 * One readable line per event. Progress with an unknown total says so rather
 * than showing a fabricated percentage.
 */
function summarise(event: LaimaEvent): string {
  const d = event.data as Record<string, unknown>;
  switch (event.event) {
    case 'inference.progress':
      return d.indeterminate
        ? `${String(d.done)} ${String(d.unit)} (total unknown)`
        : `${String(d.done)}/${String(d.total)} ${String(d.unit)}`;
    case 'artifact.created':
      return `${String(d.path)} (${String(d.bytes)} bytes)`;
    case 'run.started':
      return `recipe ${String(d.recipeId)} · ${String(d.files)} file(s)`;
    case 'run.completed':
      return `${String(d.artifacts)} artifact(s) → ${String(d.outputDirectory ?? '')}`;
    case 'request.error':
      return `${String(d.code)}: ${String(d.message)}`;
    case 'log':
      return String(d.message ?? '');
    default: {
      const text = JSON.stringify(d);
      return text === '{}' ? '' : text.slice(0, 240);
    }
  }
}
