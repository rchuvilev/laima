import { Badge } from '../../shared/components/ui.tsx';
import type { ClientStatus } from '../../shared/cli/client.ts';

/**
 * The status bar names the exact CLI the GUI is driving. If the GUI is talking
 * to a different build than the user thinks, that must be visible rather than
 * inferred from surprising behaviour.
 */
export function StatusBar({ status, version, busy, runState, onCancel }: {
  status: ClientStatus;
  version: string | null;
  busy: boolean;
  runState: string | null;
  onCancel: (() => void) | null;
}): React.JSX.Element {
  return (
    <footer className="status-bar">
      <span>
        <Badge kind={status.connected ? 'ok' : 'error'}>
          {status.connected ? `CLI pid ${status.pid}` : 'CLI not running'}
        </Badge>
      </span>
      <span className="mono truncate" title={status.commandLine}>{status.commandLine}</span>
      {version ? <span className="muted">laima {version}</span> : null}
      {runState ? <span><Badge kind={runState === 'failed' ? 'error' : 'ok'}>{runState}</Badge></span> : null}
      {busy ? <span className="muted">working…</span> : null}
      {busy && onCancel ? <button type="button" onClick={onCancel}>Stop</button> : null}
      <span className="muted truncate" title={status.note}>{status.note}</span>
    </footer>
  );
}
