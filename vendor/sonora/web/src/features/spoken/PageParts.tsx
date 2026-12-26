import type { ReactNode } from 'react';
import { ErrorState } from '../../design-system/components.js';

/** Überschrift einer Seite, groß und in Buchschrift. */
export function PageTitle({
  children,
  subtitle,
}: {
  children: ReactNode;
  subtitle?: string | undefined;
}) {
  return (
    <header className="kk-title">
      <h1>{children}</h1>
      {subtitle ? <p>{subtitle}</p> : null}
    </header>
  );
}

export function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: { label: string; onClick: () => void } | undefined;
  children: ReactNode;
}) {
  return (
    <section className="kk-section" aria-label={title}>
      <div className="kk-section__head">
        <h2>{title}</h2>
        {action ? (
          <button
            type="button"
            className="kk-link st-focus"
            onClick={action.onClick}
          >
            {action.label}
          </button>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** Drei leere Zeilen, während noch geladen wird. */
export function Loading({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3 pt-3" role="status" aria-label="Lädt">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="kk-ghost" />
      ))}
    </div>
  );
}

export function Trouble({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}) {
  return (
    <ErrorState
      title="Das hat nicht geklappt"
      message={
        error instanceof Error
          ? error.message
          : 'Versuch es gleich noch einmal.'
      }
      onRetry={onRetry}
    />
  );
}
