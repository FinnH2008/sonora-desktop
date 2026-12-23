import { useState } from 'react';
import { ConfirmDialog } from '../../vendor/sonora/web/src/design-system/components.js';
import type { DesktopState } from '../shared/state.js';

const CONNECTION_TEXT = {
  online: 'Verbunden',
  lost: 'Gerade nicht erreichbar, die App versucht es weiter',
  chosen: 'Offline-Modus ist an',
} as const;

function describeConnection({ connection, unsent }: DesktopState): string {
  const waiting =
    unsent === 0
      ? ''
      : `. ${String(unsent)} ${unsent === 1 ? 'Änderung wartet' : 'Änderungen warten'} auf den Server`;
  return `${CONNECTION_TEXT[connection]}${waiting}`;
}

const BUTTON =
  'h-11 rounded-full bg-[var(--st-fill)] px-5 text-[15px] font-semibold transition-colors hover:bg-[var(--st-fill-strong,var(--st-fill))]';

/** Woher die Musik kommt, und wie man das ändert. */
export function ServerRow({
  state,
  onAction,
}: {
  state: DesktopState;
  onAction: (route: string, body?: Record<string, unknown>) => void;
}) {
  const [isRemoving, setRemoving] = useState(false);
  const { local, server } = state;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="truncate text-[16px] font-semibold">
          {local ? 'Lieber mit Server?' : server?.name}
        </p>
        <p className="[overflow-wrap:anywhere] text-[14px] text-[var(--st-text-2)]">
          {local
            ? 'Dann hörst du dieselbe Musik auf allen deinen Geräten. Zurück geht es jederzeit.'
            : `${server?.origin ?? ''}. ${describeConnection(state)}`}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={BUTTON}
          onClick={() => {
            onAction('disconnect');
          }}
        >
          {local ? 'Verbinden' : 'Server wechseln'}
        </button>
        {server ? (
          <button
            type="button"
            className={`${BUTTON} text-[var(--sn-danger)]`}
            onClick={() => {
              setRemoving(true);
            }}
          >
            Entfernen
          </button>
        ) : null}
      </div>
      <ConfirmDialog
        open={isRemoving}
        title={`„${server?.name ?? 'Server'}“ entfernen?`}
        description="Die App meldet sich dort ab und löscht Adresse und Koffer von diesem Rechner. Auf dem Server ändert sich nichts."
        confirmLabel="Entfernen"
        onCancel={() => {
          setRemoving(false);
        }}
        onConfirm={() => {
          setRemoving(false);
          onAction('servers/remove', { origin: server?.origin });
        }}
      />
    </div>
  );
}
