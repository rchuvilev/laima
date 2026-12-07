import { useEffect, useRef, useState } from 'react';
import { requireNeutralino } from '../shared/cli/client.ts';
import { formatBytes, Spinner } from '../shared/components/ui.tsx';

/**
 * U11 — a bounded preview of one artifact.
 *
 * Two rules that are not optional:
 *  - the file is size-checked FIRST and never loaded whole into the WebView
 *    above the cap (a 4 GiB video would otherwise take the window with it);
 *  - content is rendered as TEXT inside <pre>, never as markup. Model output is
 *    untrusted input, so no raw-HTML injection escape hatch is used anywhere in
 *    this project; React's default escaping is the whole defence.
 */

const MAX_PREVIEW_BYTES = 512 * 1024;

export function PreviewDialog({ path, onClose }: { path: string; onClose: () => void }): React.JSX.Element {
  const ref = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<{ kind: 'loading' } | { kind: 'text'; body: string; bytes: number }
    | { kind: 'too-big'; bytes: number } | { kind: 'error'; message: string }>({ kind: 'loading' });

  useEffect(() => { ref.current?.showModal(); }, []);

  useEffect(() => {
    void (async () => {
      try {
        const neu = requireNeutralino();
        const stats = await neu.filesystem.getStats(path);
        if (stats.size > MAX_PREVIEW_BYTES) { setState({ kind: 'too-big', bytes: stats.size }); return; }
        const body = await neu.filesystem.readFile(path);
        setState({ kind: 'text', body, bytes: stats.size });
      } catch (err) {
        setState({ kind: 'error', message: String((err as { message?: string }).message ?? err) });
      }
    })();
  }, [path]);

  return (
    <dialog ref={ref} className="dialog dialog-wide" onCancel={onClose} onClose={onClose}>
      <h2 className="mono truncate" title={path}>{path}</h2>

      {state.kind === 'loading' ? <Spinner label="Reading" /> : null}

      {state.kind === 'too-big' ? (
        <p>
          {formatBytes(state.bytes)} is larger than the {formatBytes(MAX_PREVIEW_BYTES)} preview cap.
          <button type="button" onClick={() => { void requireNeutralino().os.open(path).catch(() => undefined); }}>
            Open externally
          </button>
        </p>
      ) : null}

      {state.kind === 'error' ? (
        <p className="hint">
          Could not read it: {state.message}
          <button type="button" onClick={() => { void requireNeutralino().os.open(path).catch(() => undefined); }}>
            Open externally
          </button>
        </p>
      ) : null}

      {state.kind === 'text' ? (
        <>
          <p className="hint">{formatBytes(state.bytes)} · shown as plain text, never rendered as markup</p>
          <pre className="preview mono">{state.body}</pre>
        </>
      ) : null}

      <div className="dialog-actions">
        <button type="button" onClick={onClose}>Close</button>
      </div>
    </dialog>
  );
}
