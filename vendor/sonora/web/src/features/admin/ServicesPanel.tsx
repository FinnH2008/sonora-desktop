import type { Setting } from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { sonoraApi } from '../../client.js';
import {
  Button,
  ErrorState,
  Input,
  Skeleton,
} from '../../design-system/components.js';
import { AdminBlock } from './AdminBlock.js';
import { useAdminAction } from './useAdminAction.js';

const REFRESH = [['admin', 'settings'], ['lastfm']];

const LINK =
  'st-focus inline-flex min-h-11 items-center gap-2 rounded-lg text-[15px] font-semibold underline underline-offset-4';

/** Gespeicherte Schlüssel kommen nur als Platzhalter zurück. */
export const isStored = (settings: readonly Setting[], key: string): boolean =>
  settings.some((setting) => setting.key === key && setting.value !== '');

function LastfmKeys({ settings }: { settings: readonly Setting[] }) {
  const { busy, run } = useAdminAction();
  const [apiKey, setApiKey] = useState('');
  const [secret, setSecret] = useState('');
  const isSet =
    isStored(settings, 'lastfm.api_key') &&
    isStored(settings, 'lastfm.shared.secret');

  const store = (key: string, value: string, done: () => void) =>
    run(
      'lastfm',
      async () => {
        await sonoraApi.adminSetSetting('lastfm.api_key', key);
        await sonoraApi.adminSetSetting('lastfm.shared.secret', value);
      },
      REFRESH,
    ).then((ok) => {
      if (ok) done();
    });

  const save = (event: FormEvent) => {
    event.preventDefault();
    void store(apiKey.trim(), secret.trim(), () => {
      setApiKey('');
      setSecret('');
    });
  };

  return (
    <form onSubmit={save} className="max-w-[520px] space-y-4">
      <p role="status" className="text-[15px] font-semibold">
        {isSet ? 'Eingerichtet' : 'Noch nicht eingerichtet'}
      </p>
      <Input
        label="API-Schlüssel"
        type="password"
        autoComplete="off"
        value={apiKey}
        onChange={(event) => {
          setApiKey(event.target.value);
        }}
      />
      <Input
        label="Geheimnis (Shared Secret)"
        type="password"
        autoComplete="off"
        hint="Gespeicherte Werte zeigt Sonora nicht wieder an."
        value={secret}
        onChange={(event) => {
          setSecret(event.target.value);
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="primary"
          disabled={busy !== null || !apiKey.trim() || !secret.trim()}
        >
          Sichern
        </Button>
        {isSet ? (
          <Button
            variant="ghost"
            disabled={busy !== null}
            onClick={() => {
              void store('', '', () => undefined);
            }}
          >
            Schlüssel entfernen
          </Button>
        ) : null}
      </div>
      <a
        className={LINK}
        href="https://www.last.fm/api/account/create"
        target="_blank"
        rel="noreferrer"
      >
        Kostenloses API-Konto anlegen ↗
      </a>
    </form>
  );
}

function AcoustIdKey({ settings }: { settings: readonly Setting[] }) {
  const { busy, run } = useAdminAction();
  const [apiKey, setApiKey] = useState('');
  const isSet = isStored(settings, 'acoustid.api_key');
  const store = (value: string) =>
    run(
      'acoustid',
      () => sonoraApi.adminSetSetting('acoustid.api_key', value),
      REFRESH,
    ).then((ok) => {
      if (ok) setApiKey('');
    });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void store(apiKey.trim());
      }}
      className="max-w-[520px] space-y-4"
    >
      <p role="status" className="text-[15px] font-semibold">
        {isSet ? 'Eingerichtet' : 'Noch nicht eingerichtet'}
      </p>
      <Input
        label="AcoustID-Schlüssel"
        type="password"
        autoComplete="off"
        hint="Beim Erkennen geht ein Fingerabdruck des Klangs an acoustid.org, nicht die Datei. Das Einlesen nutzt ihn nur, wenn die Online-Suche eingeschaltet ist."
        value={apiKey}
        onChange={(event) => {
          setApiKey(event.target.value);
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="primary"
          disabled={busy !== null || !apiKey.trim()}
        >
          Sichern
        </Button>
        {isSet ? (
          <Button
            variant="ghost"
            disabled={busy !== null}
            onClick={() => {
              void store('');
            }}
          >
            Schlüssel entfernen
          </Button>
        ) : null}
      </div>
      <a
        className={LINK}
        href="https://acoustid.org/new-application"
        target="_blank"
        rel="noreferrer"
      >
        Kostenlosen Schlüssel holen ↗
      </a>
    </form>
  );
}

/** Schlüssel für fremde Dienste, direkt in der App statt in Portainer. */
export function ServicesPanel({ onOpenAi }: { onOpenAi: () => void }) {
  const settingsQuery = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => sonoraApi.adminListSettings(),
  });
  if (settingsQuery.isLoading) {
    return <Skeleton className="h-[220px] w-full rounded-[28px]" />;
  }
  if (!settingsQuery.data) {
    return (
      <ErrorState
        title="Die Dienste lassen sich gerade nicht laden"
        onRetry={() => {
          void settingsQuery.refetch();
        }}
      />
    );
  }
  return (
    <div className="space-y-12">
      <AdminBlock
        id="services-lastfm"
        title="Last.fm"
        hint="Einmal Schlüssel eintragen. Danach verbindet jede Person ihr eigenes Konto unter „Hörverlauf“, „Scrobbeln“."
      >
        <LastfmKeys settings={settingsQuery.data.settings} />
      </AdminBlock>
      <AdminBlock
        id="services-acoustid"
        title="AcoustID"
        hint="Erkennt Titel am Klang: beim Einlesen, wenn weder Datei noch Ordner einen Künstler nennen, und auf Knopfdruck unter „Metadaten bearbeiten“."
      >
        <AcoustIdKey settings={settingsQuery.data.settings} />
      </AdminBlock>
      <AdminBlock
        id="services-listenbrainz"
        title="ListenBrainz"
        hint="Braucht keinen Schlüssel für den Server."
      >
        <p className="text-[15px] text-[var(--st-text-2)]">
          Jede Person trägt ihr eigenes Token unter „Hörverlauf“, „Scrobbeln“
          ein.
        </p>
      </AdminBlock>
      <AdminBlock
        id="services-ai"
        title="KI"
        hint="Modell, Adresse und Schlüssel für die KI-Playlists."
      >
        <Button variant="secondary" onClick={onOpenAi}>
          Zu den KI-Einstellungen
        </Button>
      </AdminBlock>
    </div>
  );
}
