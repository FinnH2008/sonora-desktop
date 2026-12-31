import type { LastfmStatusResponse } from '@sonora/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { sonoraApi } from '../../client.js';
import {
  Button,
  ConfirmDialog,
  Switch,
  useToast,
} from '../../design-system/components.js';

const KEY = ['lastfm'];

/** Was unter der Überschrift steht. */
export function lastfmLine(status: LastfmStatusResponse): string {
  if (!status.configured) {
    return 'Noch nicht eingerichtet. Wer den Server verwaltet, trägt die Schlüssel unter „Verwaltung“, „Dienste“ ein.';
  }
  if (!status.connected) {
    return status.waiting
      ? 'Erlaube Sonora auf der Seite von Last.fm und tippe danach auf „Fertig“.'
      : 'Verbinde dein Konto, dann trägt Sonora dort ein, was du hörst.';
  }
  const { sent, pending, failed } = status.counts;
  return [
    `Verbunden als ${status.username ?? 'unbekannt'}`,
    `${String(sent)} übertragen`,
    pending > 0 ? `${String(pending)} warten` : null,
    failed > 0 ? `${String(failed)} fehlgeschlagen` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function LastfmCard() {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [approval, setApproval] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { data: status } = useQuery({
    queryKey: KEY,
    queryFn: () => sonoraApi.getLastfm(),
  });
  if (!status) return null;

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: KEY });
    } catch (error) {
      pushToast(
        error instanceof Error ? error.message : 'Das hat nicht geklappt',
        'danger',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="lastfm-title"
      className="max-w-[640px] space-y-4 rounded-[28px] border border-[var(--st-hairline)] p-6"
    >
      <h2 id="lastfm-title" className="st-display text-[24px] font-bold">
        Last.fm
      </h2>
      <p role="status" className="text-[15px] text-[var(--st-text-2)]">
        {lastfmLine(status)}
      </p>
      {status.lastError ? (
        <p className="text-[13px] text-[var(--sn-danger)]">
          {status.lastError}
        </p>
      ) : null}
      {status.connected ? (
        <>
          <Switch
            checked={status.enabled}
            onChange={(enabled) => {
              void run(() => sonoraApi.setLastfmEnabled(enabled));
            }}
            label="Gehörtes an Last.fm senden"
            description="Der laufende Titel und alles über 30 Sekunden, das du zu Ende hörst."
          />
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setConfirmOpen(true);
            }}
          >
            Verbindung trennen
          </Button>
        </>
      ) : status.configured ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={status.waiting ? 'secondary' : 'primary'}
            disabled={busy}
            onClick={() => {
              void run(async () => {
                const { url } = await sonoraApi.connectLastfm();
                setApproval(url);
              });
            }}
          >
            {status.waiting ? 'Neu beginnen' : 'Mit Last.fm verbinden'}
          </Button>
          {approval ? (
            // Ein echter Link: Safari blockt Fenster, die erst später aufgehen.
            <a
              href={approval}
              target="_blank"
              rel="noreferrer"
              className="st-focus inline-flex min-h-11 items-center rounded-lg px-2 text-[15px] font-semibold underline underline-offset-4"
            >
              Seite von Last.fm öffnen ↗
            </a>
          ) : null}
          {status.waiting ? (
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => {
                void run(async () => {
                  await sonoraApi.finishLastfm();
                  setApproval(null);
                });
              }}
            >
              Fertig
            </Button>
          ) : null}
        </div>
      ) : null}
      <ConfirmDialog
        open={confirmOpen}
        title="Verbindung zu Last.fm trennen?"
        description="Wartende Titel werden verworfen. Was schon bei Last.fm steht, bleibt dort."
        confirmLabel="Trennen"
        cancelLabel="Abbrechen"
        variant="danger"
        busy={busy}
        onCancel={() => {
          setConfirmOpen(false);
        }}
        onConfirm={() => {
          void run(() => sonoraApi.disconnectLastfm()).then(() => {
            setConfirmOpen(false);
          });
        }}
      />
    </section>
  );
}
