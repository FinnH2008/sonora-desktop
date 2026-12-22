import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useState } from 'react';
import {
  ConfirmDialog,
  SegmentedControl,
  Switch,
} from '../../vendor/sonora/web/src/design-system/components.js';
import { SPRING } from '../../vendor/sonora/web/src/studio/motion.js';
import type { DesktopState, LocalState } from '../shared/state.js';
import { describeScan, formatTracks } from './format.js';

function Row({ index, children }: { index: number; children: ReactNode }) {
  return (
    <motion.li
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING.soft, delay: index * 0.05 }}
      className="border-b border-[var(--st-hairline)] py-5 last:border-0"
    >
      {children}
    </motion.li>
  );
}

const CONNECTION_TEXT = {
  online: 'Verbunden',
  lost: 'Gerade nicht erreichbar, die App versucht es weiter',
  chosen: 'Offline-Modus ist an',
} as const;

/** Die Musikordner dieses Rechners. */
function Folders({
  local,
  onAction,
}: {
  local: LocalState;
  onAction: (route: string, body?: Record<string, unknown>) => void;
}) {
  const { folders, scan } = local;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[16px] font-semibold">Musikordner</p>
          <p className="st-tabular text-[14px] text-[var(--st-text-2)]">
            {describeScan(scan)}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={scan.running || folders.length === 0}
            className="h-11 rounded-full bg-[var(--st-fill)] px-5 text-[15px] font-semibold transition-opacity disabled:opacity-40"
            onClick={() => {
              onAction('folders/rescan');
            }}
          >
            Neu einlesen
          </button>
          <button
            type="button"
            className="h-11 rounded-full bg-[var(--st-text)] px-5 text-[15px] font-semibold text-[var(--st-bg)]"
            onClick={() => {
              onAction('folders/add');
            }}
          >
            Ordner hinzufügen
          </button>
        </div>
      </div>
      <ul className="mt-4">
        <AnimatePresence initial={false}>
          {folders.map((folder) => (
            <motion.li
              key={folder.path}
              layout
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={SPRING.soft}
              className="overflow-hidden"
            >
              <div className="flex items-center gap-4 py-2">
                <span
                  aria-hidden="true"
                  className="relative h-10 w-10 shrink-0 overflow-hidden rounded-full"
                >
                  <span
                    className="kf-disc"
                    data-spinning={scan.running && !folder.missing}
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold">
                    {folder.name}
                  </span>
                  <span className="block truncate text-[13px] text-[var(--st-text-2)]">
                    {folder.missing
                      ? 'Gerade nicht erreichbar. Die Titel bleiben in der Liste.'
                      : `${formatTracks(folder.trackCount)}, ${folder.path}`}
                  </span>
                </span>
                <button
                  type="button"
                  aria-label={`${folder.name} entfernen`}
                  className="h-10 rounded-full px-3 text-[14px] font-semibold text-[var(--st-text-2)] hover:text-[var(--st-text)]"
                  onClick={() => {
                    onAction('folders/remove', { path: folder.path });
                  }}
                >
                  Entfernen
                </button>
              </div>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    </>
  );
}

function describeConnection({ connection, unsent }: DesktopState): string {
  const waiting =
    unsent === 0
      ? ''
      : `. ${String(unsent)} ${unsent === 1 ? 'Änderung wartet' : 'Änderungen warten'} auf den Server`;
  return `${CONNECTION_TEXT[connection]}${waiting}`;
}

export function SettingsStage({
  state,
  onAction,
}: {
  state: DesktopState;
  onAction: (route: string, body?: Record<string, unknown>) => void;
}) {
  const [isLeaving, setLeaving] = useState(false);
  const { settings, server, local } = state;
  return (
    <div className="relative min-h-0 flex-1 overflow-y-auto px-6 pb-12 md:px-12">
      <ul className="mx-auto max-w-[680px]">
        {local ? (
          <Row index={0}>
            <Folders local={local} onAction={onAction} />
          </Row>
        ) : (
          <>
            <Row index={0}>
              <Switch
                label="Offline-Modus"
                description="Die App fragt den Server nicht und zeigt nur, was im Koffer liegt."
                checked={state.connection === 'chosen'}
                onChange={(chosen) => {
                  onAction('offline', { chosen });
                }}
              />
            </Row>
            <Row index={1}>
              <p className="text-[16px] font-semibold">Qualität im Koffer</p>
              <p className="mb-3 mt-0.5 text-[14px] leading-snug text-[var(--st-text-2)]">
                Kompakt braucht etwa ein Fünftel des Platzes von FLAC. Gilt für
                alles, was du ab jetzt einpackst.
              </p>
              <SegmentedControl
                ariaLabel="Qualität im Koffer"
                value={settings.quality}
                onChange={(quality) => {
                  onAction('settings', { quality });
                }}
                options={[
                  { value: 'original', label: 'Original' },
                  { value: 'compact', label: 'Kompakt' },
                ]}
              />
            </Row>
          </>
        )}
        <Row index={2}>
          <Switch
            label="Beim Schließen weiterspielen"
            description="Das Fenster verschwindet, Sonora bleibt unten rechts im Infobereich."
            checked={settings.closeToTray}
            onChange={(closeToTray) => {
              onAction('settings', { closeToTray });
            }}
          />
        </Row>
        <Row index={3}>
          <Switch
            label="Mit Windows starten"
            description="Sonora wartet nach dem Anmelden im Infobereich."
            checked={settings.autostart}
            onChange={(autostart) => {
              onAction('settings', { autostart });
            }}
          />
        </Row>
        <Row index={4}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-[16px] font-semibold">
                {local ? 'Lieber mit Server?' : server?.origin}
              </p>
              <p className="text-[14px] text-[var(--st-text-2)]">
                {local
                  ? 'Dann hörst du dieselbe Musik auf allen deinen Geräten.'
                  : describeConnection(state)}
              </p>
            </div>
            <button
              type="button"
              className="h-11 rounded-full bg-[var(--st-fill)] px-5 text-[15px] font-semibold"
              onClick={() => {
                if (local) onAction('disconnect');
                else setLeaving(true);
              }}
            >
              {local ? 'Verbinden' : 'Server wechseln'}
            </button>
          </div>
        </Row>
      </ul>
      <p className="mx-auto max-w-[680px] pt-4 text-[13px] text-[var(--st-text-3)]">
        Sonora für Windows {state.version}. Freie Software unter der
        AGPL-3.0-only.
      </p>
      <ConfirmDialog
        open={isLeaving}
        title="Server wechseln?"
        description="Du meldest dich ab. Dein Koffer bleibt auf diesem Rechner und ist wieder da, wenn du dich mit demselben Konto anmeldest."
        confirmLabel="Wechseln"
        variant="primary"
        onCancel={() => {
          setLeaving(false);
        }}
        onConfirm={() => {
          setLeaving(false);
          onAction('disconnect');
        }}
      />
    </div>
  );
}
