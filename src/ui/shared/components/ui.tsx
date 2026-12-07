import type { ReactNode, ChangeEvent } from 'react';
import type { StructuredError } from '../../../contracts/types.ts';

/**
 * Native DOM controls with scoped classes and real labels — no component
 * framework, per ARCHITECTURE.md §1. Every input is associated with its label
 * so the keyboard and a screen reader both work.
 */

let autoId = 0;
const nextId = (): string => `f${++autoId}`;

export function Field({ label, hint, children, id }: {
  label: string; hint?: string; children: (id: string) => ReactNode; id?: string;
}): React.JSX.Element {
  const fieldId = id ?? nextId();
  return (
    <div className="field">
      <label htmlFor={fieldId}>{label}</label>
      {children(fieldId)}
      {hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}

export function TextInput({ id, value, onChange, placeholder, onBlur, disabled, type = 'text' }: {
  id?: string; value: string; onChange: (v: string) => void; placeholder?: string;
  onBlur?: () => void; disabled?: boolean; type?: string;
}): React.JSX.Element {
  return (
    <input
      id={id}
      type={type}
      value={value}
      placeholder={placeholder}
      disabled={disabled}
      onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
      {...(onBlur ? { onBlur } : {})}
    />
  );
}

export function Select({ id, value, onChange, options, disabled }: {
  id?: string; value: string; onChange: (v: string) => void;
  options: { value: string; label: string }[]; disabled?: boolean;
}): React.JSX.Element {
  return (
    <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export function Checkbox({ checked, onChange, label, disabled }: {
  checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean;
}): React.JSX.Element {
  return (
    <label className="checkbox">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function Badge({ kind, children, title }: {
  kind: 'verified' | 'candidate' | 'ok' | 'warn' | 'error' | 'muted'; children: ReactNode; title?: string;
}): React.JSX.Element {
  return <span className={`badge badge-${kind}`} {...(title ? { title } : {})}>{children}</span>;
}

/**
 * Errors are shown with their stable code and the CLI's own hint. The GUI never
 * invents an explanation for a failure it did not diagnose.
 */
export function ErrorBanner({ error, onDismiss }: {
  error: StructuredError; onDismiss?: () => void;
}): React.JSX.Element {
  return (
    <div className="banner banner-error" role="alert">
      <div className="banner-head">
        <code>{error.code}</code>
        {onDismiss ? <button type="button" className="link" onClick={onDismiss} aria-label="Dismiss">×</button> : null}
      </div>
      <p>{error.message}</p>
      {error.hint ? <p className="hint">{error.hint}</p> : null}
      {error.retryable ? <p className="hint">This error is retryable.</p> : null}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }): React.JSX.Element {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {children}
    </div>
  );
}

export function Spinner({ label }: { label: string }): React.JSX.Element {
  return <p className="spinner" role="status">{label}…</p>;
}

export function Panel({ title, actions, children }: {
  title: string; actions?: ReactNode; children: ReactNode;
}): React.JSX.Element {
  return (
    <section className="panel" aria-label={title}>
      <header className="panel-head">
        <h2>{title}</h2>
        {actions ? <div className="panel-actions">{actions}</div> : null}
      </header>
      <div className="panel-body">{children}</div>
    </section>
  );
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) return 'unknown';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i += 1; }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[i]}`;
}
