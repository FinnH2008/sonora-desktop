import { AnimatePresence, motion } from 'motion/react';
import { useMemo, useState } from 'react';
import { ConfirmDialog } from '../../vendor/sonora/web/src/design-system/components.js';
import { useCoverPalette } from '../../vendor/sonora/web/src/studio/CatalogParts.js';
import { SPRING } from '../../vendor/sonora/web/src/studio/motion.js';
import type {
  CollectionView,
  DesktopState,
  LocalState,
} from '../shared/state.js';
import { Crate, coverUrl, viewKey } from './Crate.js';
import { clampIndex } from './crate-model.js';
import {
  describeCollection,
  describeScan,
  formatBytes,
  formatTracks,
  isLoading,
  overallProgress,
} from './format.js';

function RoundButton({
  children,
  onClick,
  primary = false,
  disabled = false,
}: {
  children: string;
  onClick: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.95 }}
      disabled={disabled}
      onClick={onClick}
      className={`h-11 rounded-full px-5 text-[15px] font-semibold transition-[background-color,opacity] duration-200 disabled:opacity-35 ${
        primary
          ? 'bg-[var(--st-text)] text-[var(--st-bg)]'
          : 'bg-[var(--st-fill)] text-[var(--st-text)] hover:bg-[var(--st-hairline-strong)]'
      }`}
    >
      {children}
    </motion.button>
  );
}

function EmptyCase({
  canPack,
  onPack,
}: {
  canPack: boolean;
  onPack: () => void;
}) {
  return (
    <div className="mx-auto grid max-w-[460px] justify-items-center gap-5 self-center px-8 text-center">
      <div className="relative h-[190px] w-[210px]" aria-hidden="true">
        <motion.span
          className="absolute left-[25px] top-0 h-[160px] w-[160px]"
          animate={{ y: [-26, 26, -26] }}
          transition={{ duration: 4.4, repeat: Infinity, ease: 'easeInOut' }}
        >
          <span className="kf-disc" data-spinning="true" />
        </motion.span>
        <span
          className="kf-front"
          style={{ width: 210, height: 92, borderRadius: 12 }}
        >
          <span className="kf-corner" data-side="left" />
          <span className="kf-corner" data-side="right" />
        </span>
      </div>
      <h2 className="st-display text-[34px] font-semibold leading-tight">
        Dein Koffer ist leer
      </h2>
      <p className="text-[16px] leading-relaxed text-[var(--st-text-2)]">
        Was du einpackst, spielt auch ohne Server und Internet. Öffne ein Album
        oder eine Playlist, tippe auf die drei Punkte und wähle „Offline
        verfügbar machen“.
      </p>
      <RoundButton primary onClick={onPack} disabled={!canPack}>
        Favoriten einpacken
      </RoundButton>
    </div>
  );
}

/** Noch nichts da: Entweder liest die App gerade, oder ihr fehlt ein Ordner. */
function EmptyShelf({
  local: { scan, folders },
  onAction,
}: {
  local: LocalState;
  onAction: (route: string) => void;
}) {
  return (
    <div className="grid min-h-0 flex-1 place-content-center justify-items-center gap-5 px-8 text-center">
      <span className="relative h-[190px] w-[190px]" aria-hidden="true">
        <span className="kf-disc" data-spinning={scan.running} />
      </span>
      <h2 className="st-display st-tabular text-[34px] font-semibold leading-tight">
        {scan.running
          ? describeScan(scan)
          : folders.length === 0
            ? 'Welcher Ordner darf es sein?'
            : 'Hier liegt noch keine Musik'}
      </h2>
      {scan.running ? null : (
        <RoundButton
          primary
          onClick={() => {
            onAction('folders/add');
          }}
        >
          Ordner hinzufügen
        </RoundButton>
      )}
    </div>
  );
}

/** Der Koffer: alles, was ohne Server spielt. Ohne Server das Regal. */
export function CaseStage({
  state,
  onAction,
  onOpen,
}: {
  state: DesktopState;
  onAction: (route: string, body?: Record<string, unknown>) => void;
  onOpen: (view: CollectionView) => void;
}) {
  const { collections, storage, transfer, local } = state;
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [removing, setRemoving] = useState<CollectionView | null>(null);
  const selected = clampIndex(
    Math.max(
      0,
      collections.findIndex((view) => viewKey(view) === selectedKey),
    ),
    Math.max(1, collections.length),
  );
  const view = collections[selected];
  const palette = useCoverPalette(
    coverUrl(view?.coverId ?? null),
    view?.title ?? 'Koffer',
  );
  const progress = useMemo(
    () =>
      local
        ? local.scan.running
          ? local.scan.done / Math.max(1, local.scan.total)
          : null
        : overallProgress(collections),
    [collections, local],
  );
  const hasFavorites = collections.some((item) => item.kind === 'favorites');
  const isOnline = state.connection === 'online';
  const packFavorites = () => {
    onAction('collections/add', { kind: 'favorites' });
  };

  if (!view && local) return <EmptyShelf local={local} onAction={onAction} />;
  if (!view) {
    return (
      <div className="grid min-h-0 flex-1">
        <EmptyCase
          canPack={isOnline && state.userName !== null}
          onPack={packFavorites}
        />
      </div>
    );
  }

  return (
    <>
      <motion.div
        aria-hidden="true"
        className="kf-aura"
        animate={{
          background: `radial-gradient(circle at 66% 38%, ${palette.mesh1Hex}, transparent 46%), radial-gradient(circle at 38% 70%, ${palette.mesh2Hex}, transparent 44%)`,
        }}
        transition={{ duration: 0.9 }}
      />
      <div className="relative grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] items-center gap-x-6 px-6 md:grid-cols-[minmax(300px,4fr)_7fr] md:grid-rows-1 md:px-12">
        <div className="order-2 min-w-0 pb-4 pt-4 md:order-1 md:pb-16">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={viewKey(view)}
              initial={{ opacity: 0, y: 26, filter: 'blur(8px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              exit={{ opacity: 0, y: -26, filter: 'blur(8px)' }}
              transition={SPRING.soft}
            >
              <h2 className="st-display line-clamp-3 text-[clamp(28px,3.9vw,54px)] font-semibold leading-[1.02]">
                {view.title}
              </h2>
              <p className="mt-2 truncate text-[18px] text-[var(--st-text-2)]">
                {view.subtitle}
              </p>
            </motion.div>
          </AnimatePresence>
          <p className="st-tabular mt-4 text-[14.5px] text-[var(--st-text-2)]">
            {local
              ? `${formatTracks(view.total)}, ${formatBytes(view.bytes)}`
              : describeCollection(view, state)}
          </p>
          {transfer.problem ? (
            <p className="mt-2 text-[14.5px] text-[var(--sn-danger)]">
              {transfer.problem}
            </p>
          ) : null}
          <div className="mt-6 flex flex-wrap gap-2.5">
            <RoundButton
              primary
              disabled={view.done === 0}
              onClick={() => {
                onAction('collections/play', { kind: view.kind, id: view.id });
              }}
            >
              Abspielen
            </RoundButton>
            <RoundButton
              onClick={() => {
                onOpen(view);
              }}
            >
              Öffnen
            </RoundButton>
            {view.failed > 0 && isOnline && !isLoading(view) ? (
              <RoundButton
                onClick={() => {
                  onAction('transfer/resume');
                }}
              >
                Noch einmal laden
              </RoundButton>
            ) : null}
            {local ? null : (
              <RoundButton
                onClick={() => {
                  setRemoving(view);
                }}
              >
                Auspacken
              </RoundButton>
            )}
          </div>
        </div>
        <div className="order-1 h-full min-h-0 md:order-2">
          <Crate
            name={local ? 'Regal' : 'Koffer'}
            views={collections}
            selected={selected}
            isRunning={!transfer.paused && isOnline}
            onSelect={(index) => {
              const next = collections[index];
              if (next) setSelectedKey(viewKey(next));
            }}
            onOpen={() => {
              onOpen(view);
            }}
          />
        </div>
      </div>

      <footer className="relative flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-[var(--st-hairline)] bg-[var(--st-glass)] px-6 py-3.5 text-[13.5px] md:px-12">
        <span className="st-tabular min-w-0 text-[var(--st-text-2)]">
          {local?.scan.running ? `${describeScan(local.scan)}, ` : ''}
          {formatTracks(storage.trackCount)}, {formatBytes(storage.usedBytes)}
          {local || storage.freeBytes === null
            ? ''
            : `, ${formatBytes(storage.freeBytes)} frei`}
        </span>
        {progress === null ? (
          <span className="flex-1" />
        ) : (
          <div
            className="kf-light min-w-[120px] flex-1"
            role="progressbar"
            aria-label="Fortschritt"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
          >
            <motion.span
              className="absolute inset-0 origin-left rounded-[3px] bg-[var(--st-accent)]"
              initial={{ scaleX: 0 }}
              animate={{ scaleX: progress }}
              transition={SPRING.glide}
            />
          </div>
        )}
        {local ? (
          <button
            type="button"
            className="font-semibold text-[var(--st-accent)]"
            onClick={() => {
              onAction('folders/add');
            }}
          >
            Ordner hinzufügen
          </button>
        ) : null}
        {progress !== null && isOnline && !local ? (
          <button
            type="button"
            className="font-semibold text-[var(--st-accent)]"
            onClick={() => {
              onAction(transfer.paused ? 'transfer/resume' : 'transfer/pause');
            }}
          >
            {transfer.paused ? 'Weiter laden' : 'Anhalten'}
          </button>
        ) : null}
        {!hasFavorites && isOnline && !local ? (
          <button
            type="button"
            className="font-semibold text-[var(--st-accent)]"
            onClick={packFavorites}
          >
            Favoriten einpacken
          </button>
        ) : null}
      </footer>

      <ConfirmDialog
        open={removing !== null}
        title={`„${removing?.title ?? ''}“ auspacken?`}
        description="Die Titel verschwinden von diesem Rechner. Auf dem Server bleibt alles, wie es ist."
        confirmLabel="Auspacken"
        onCancel={() => {
          setRemoving(null);
        }}
        onConfirm={() => {
          if (removing) {
            onAction('collections/remove', {
              kind: removing.kind,
              id: removing.id,
            });
          }
          setRemoving(null);
        }}
      />
    </>
  );
}
