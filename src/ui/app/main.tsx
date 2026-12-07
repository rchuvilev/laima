import { StrictMode, Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';

/**
 * Entry point. Neutralino's client library is loaded by index.html before this
 * bundle, so `Neutralino.init()` can run immediately; App renders a plain
 * explanation when the shell is absent rather than a blank page.
 */

if (globalThis.Neutralino) {
  globalThis.Neutralino.init();
  // The window keeps running the CLI transport as a child; closing it should
  // end the process group rather than orphan the CLI.
  globalThis.addEventListener('beforeunload', () => {
    void globalThis.Neutralino?.app.exit().catch(() => undefined);
  });
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  override render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="fatal">
          <h1>The GUI crashed</h1>
          <pre className="mono">{this.state.error.message}</pre>
          <p className="hint">
            Nothing on disk was touched by this crash: every change goes through the CLI,
            which writes atomically under a lock.
          </p>
          <button type="button" onClick={() => globalThis.location.reload()}>Reload</button>
        </div>
      );
    }
    return this.props.children;
  }
}

const host = document.getElementById('root');
if (!host) throw new Error('#root is missing from index.html');

createRoot(host).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
