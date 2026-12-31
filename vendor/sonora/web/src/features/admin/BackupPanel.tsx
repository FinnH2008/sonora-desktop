import './backup.css';
import type { Backup } from '@sonora/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import {
  type CSSProperties,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { sonoraApi } from '../../client.js';
import {
  Button,
  ConfirmDialog,
  ErrorState,
  Sheet,
  Skeleton,
} from '../../design-system/components.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { isStandalone } from '../../utils/app-features.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { AdminBlock } from './AdminBlock.js';
import {
  backupFacts,
  backupTime,
  backupTimeInText,
  describeDeck,
  formatSize,
  missingSpan,
  reasonOf,
} from './backup-model.js';
import { Cassette } from './Cassette.js';
import { useAdminAction } from './useAdminAction.js';

const KEY = ['admin', 'backups'];
const POLL_MS = 400;
const LONG_WAIT_MS = 90_000;
/** Sonst blitzt das Zurückspulen auf schnellen Servern nur auf. */
const MIN_REWIND_MS = 2400;

/**
 * Deckt die App zu, während Sonora zurückspult und neu startet. Weiter geht es,
 * sobald der Server mit neuer Kennung antwortet oder die Anmeldung verlangt.
 */
function Rewinding({ backup, bootId }: { backup: Backup; bootId: string }) {
  const [isRestarting, setIsRestarting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [isLate, setIsLate] = useState(false);

  useEffect(() => {
    let isActive = true;
    let timer = 0;
    const startedAt = Date.now();
    const look = async () => {
      const answer = await sonoraApi.adminPeekBackups();
      if (!isActive) return;
      const waited = Date.now() - startedAt;
      const isBack =
        answer === 'signed-out' ||
        (answer !== null && answer.bootId !== bootId);
      if (isBack && waited >= MIN_REWIND_MS) {
        window.location.reload();
        return;
      }
      if (isBack || !answer) setIsRestarting(true);
      else if (answer.job) setProgress(answer.job.progress);
      setIsLate(!isBack && waited > LONG_WAIT_MS);
      timer = window.setTimeout(() => void look(), POLL_MS);
    };
    void look();
    return () => {
      isActive = false;
      window.clearTimeout(timer);
    };
  }, [bootId]);

  const now = new Date();
  const { color, label } = reasonOf(backup.reason);
  const title = backupTime(backup.createdAt, now);
  return createPortal(
    <motion.div
      role="alertdialog"
      aria-modal="true"
      aria-label="Sicherung wird wiederhergestellt"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.35 }}
      className="rewind"
    >
      <motion.div
        initial={{ scale: 0.7, rotateX: 40, y: 120 }}
        animate={{ scale: 1, rotateX: 0, y: 0 }}
        transition={SPRING.glide}
        className="rewind__tape"
      >
        <Cassette
          color={color}
          title={title}
          note={label}
          progress={1 - progress}
          speed={isRestarting ? -900 : -620}
        />
      </motion.div>
      <div role="status" className="max-w-[34ch] text-center">
        <p className="st-display text-[30px] font-extrabold leading-tight">
          Zurück zum Stand von {backupTimeInText(backup.createdAt, now)}
        </p>
        <p className="mt-3 text-[16px] text-[#b9babf]">
          {isLate
            ? `Das dauert länger als sonst. ${isStandalone() ? 'Beende die App und öffne sie noch einmal.' : 'Schau ins Protokoll des Containers oder lade die Seite neu.'}`
            : isRestarting
              ? 'Sonora startet neu, die App öffnet sich gleich von selbst.'
              : 'Der jetzige Stand wird vorher gesichert. Lass die Seite offen.'}
        </p>
      </div>
      {isLate ? (
        <Button
          variant="secondary"
          onClick={() => {
            window.location.reload();
          }}
        >
          Seite neu laden
        </Button>
      ) : null}
    </motion.div>,
    document.body,
  );
}

function BackupSheet({
  backup,
  canRestore,
  onClose,
  onRestore,
}: {
  backup: Backup;
  canRestore: boolean;
  onClose: () => void;
  onRestore: () => void;
}) {
  const { busy, run } = useAdminAction();
  const [asking, setAsking] = useState<'restore' | 'delete' | null>(null);
  const now = new Date();
  const { color, label } = reasonOf(backup.reason);
  const title = backupTime(backup.createdAt, now);
  return (
    <Sheet open onClose={onClose} title={title} subtitle={backupFacts(backup)}>
      <div className="space-y-6">
        <motion.div
          initial={{ rotateY: -70, x: -60, opacity: 0 }}
          animate={{ rotateY: 0, x: 0, opacity: 1 }}
          transition={SPRING.bouncy}
          className="mx-auto max-w-[320px]"
        >
          <Cassette
            color={color}
            title={title}
            note={label}
            progress={1}
            speed={0}
          />
        </motion.div>
        <div className="space-y-2.5">
          {canRestore ? (
            <Button
              fullWidth
              onClick={() => {
                setAsking('restore');
              }}
            >
              Zurück zu diesem Stand
            </Button>
          ) : null}
          <Button
            variant="secondary"
            fullWidth
            onClick={() => {
              window.location.assign(sonoraApi.getBackupDownloadUrl(backup.id));
            }}
          >
            Herunterladen
          </Button>
          <Button
            variant="ghost"
            fullWidth
            onClick={() => {
              setAsking('delete');
            }}
          >
            Löschen
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={asking === 'restore'}
        title={`Zurück zum Stand von ${backupTimeInText(backup.createdAt, now)}?`}
        description={`${isStandalone() ? 'Playlists, Favoriten und Verlauf' : 'Playlists, Favoriten, Verlauf und Konten'} sind dann wieder wie damals. Was ${missingSpan(backup.createdAt, now)} dazukam, fehlt, deine Musikdateien bleiben unberührt. Der jetzige Stand wird vorher gesichert. Sonora startet kurz neu${isStandalone() ? '' : ', vielleicht meldest du dich danach mit dem Passwort von damals an'}.`}
        confirmLabel="Wiederherstellen"
        onCancel={() => {
          setAsking(null);
        }}
        onConfirm={onRestore}
      />
      <ConfirmDialog
        open={asking === 'delete'}
        title="Diese Sicherung löschen?"
        description="Zu diesem Stand kommst du dann nicht mehr zurück."
        confirmLabel="Löschen"
        busy={busy === 'delete'}
        onCancel={() => {
          setAsking(null);
        }}
        onConfirm={() => {
          void run('delete', () => sonoraApi.adminDeleteBackup(backup.id), [
            KEY,
          ]).then((ok) => {
            setAsking(null);
            if (ok) onClose();
          });
        }}
      />
    </Sheet>
  );
}

function Shelf({
  backups,
  onOpen,
}: {
  backups: readonly Backup[];
  onOpen: (id: string) => void;
}) {
  const now = new Date();
  return (
    <ul className="tape-shelf">
      <AnimatePresence initial={false} mode="popLayout">
        {backups.map((backup, index) => {
          const { color, label } = reasonOf(backup.reason);
          return (
            <motion.li
              key={backup.id}
              layout="position"
              initial={{ x: 140, rotate: 4, opacity: 0 }}
              animate={{ x: 0, rotate: 0, opacity: 1 }}
              exit={{ x: -160, opacity: 0 }}
              transition={{
                ...SPRING.bouncy,
                delay: staggerDelay(index, 0.04),
              }}
            >
              <button
                type="button"
                onClick={() => {
                  onOpen(backup.id);
                }}
                className="tape-spine"
                style={{ '--spine': color } as CSSProperties}
              >
                <span className="tape-spine__label">
                  <span className="block truncate text-[16px] font-bold">
                    {backupTime(backup.createdAt, now)}
                  </span>
                  <span className="block truncate text-[13px] opacity-75">
                    {`${label}, ${formatSize(backup.sizeBytes)}`}
                  </span>
                </span>
                {backup.version ? (
                  <span className="tape-spine__version st-tabular">
                    {`Sonora ${backup.version}`}
                  </span>
                ) : null}
              </button>
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ul>
  );
}

/** Sicherung: ein Kassettendeck und darunter das Regal mit allen Ständen. */
export function BackupPanel() {
  const { busy, run } = useAdminAction();
  const queryClient = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);
  /** Mit der Kennung von vorher; die der Liste ändert sich beim Neustart mit. */
  const [rewinding, setRewinding] = useState<{
    backup: Backup;
    bootId: string;
  } | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const query = useQuery({
    queryKey: KEY,
    queryFn: () => sonoraApi.adminListBackups(),
    refetchInterval: (state) => (state.state.data?.job ? POLL_MS : false),
  });
  const { data } = query;
  const job = data?.job ?? null;
  const isBusy = job !== null || busy !== null;
  const deck = useMemo(
    () => (data ? describeDeck(data, new Date(), isStandalone()) : null),
    [data],
  );

  const wasSaving = useRef(false);
  useEffect(() => {
    if (wasSaving.current && !job) triggerHapticFeedback(18);
    wasSaving.current = job !== null;
  }, [job]);

  if (query.isError && !data) {
    return (
      <ErrorState
        title="Die Sicherungen sind gerade nicht erreichbar"
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }
  if (!data || !deck) return <Skeleton variant="row" count={3} />;

  const latest = data.backups[0];
  const opened = data.backups.find(({ id }) => id === openId);
  const percent = job ? Math.floor(job.progress * 100) : null;
  const headline =
    job?.kind === 'upload' || busy === 'upload'
      ? 'Wird geprüft'
      : job
        ? 'Wird gesichert'
        : deck.headline;

  return (
    <div className="space-y-14">
      <section
        aria-label="Stand der Sicherung"
        className="deck"
        data-working={isBusy}
      >
        <div className="deck__slot">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={job ? 'neu' : (latest?.id ?? 'leer')}
              initial={{ y: -150, rotateX: 45, opacity: 0 }}
              animate={{ y: 0, rotateX: 0, opacity: 1 }}
              exit={{ y: 120, opacity: 0, transition: { duration: 0.24 } }}
              transition={SPRING.bouncy}
            >
              <Cassette
                color={
                  job || !latest ? '#ffcf5c' : reasonOf(latest.reason).color
                }
                title={
                  job || !latest
                    ? 'Neue Sicherung'
                    : backupTime(latest.createdAt, new Date())
                }
                note={job || !latest ? '' : reasonOf(latest.reason).label}
                progress={job ? job.progress : latest ? 1 : 0}
                speed={isBusy ? 420 : 0}
              />
            </motion.div>
          </AnimatePresence>
        </div>
        <div className="min-w-0 space-y-6">
          <div className="flex items-start justify-between gap-4">
            <div role="status" className="min-w-0">
              <AnimatePresence mode="wait" initial={false}>
                <motion.p
                  key={headline}
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -14, transition: { duration: 0.14 } }}
                  transition={SPRING.soft}
                  className="st-display text-[28px] font-extrabold leading-[1.1] sm:text-[34px]"
                >
                  {headline}
                </motion.p>
              </AnimatePresence>
              <p className="mt-2 max-w-[42ch] text-[15px] text-[#b9babf]">
                {isBusy
                  ? 'Du kannst weiterhören und die Seite verlassen.'
                  : deck.detail}
              </p>
            </div>
            {percent !== null ? (
              <p
                role="progressbar"
                aria-label={headline}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                className="tape__percent st-display st-tabular"
              >
                {percent}
                <span aria-hidden="true"> %</span>
              </p>
            ) : null}
          </div>
          <Button
            className="deck__button"
            disabled={isBusy}
            onClick={() => {
              void run(
                'save',
                async () => {
                  queryClient.setQueryData(
                    KEY,
                    await sonoraApi.adminCreateBackup(),
                  );
                },
                [KEY],
              );
            }}
          >
            Jetzt sichern
          </Button>
        </div>
      </section>

      <AdminBlock
        id="admin-backups"
        title="Regal"
        hint="Tippe auf eine Sicherung, um diesen Stand wiederherzustellen. Vor jedem Update legt Sonora automatisch eine an."
      >
        {data.backups.length > 0 ? (
          <Shelf backups={data.backups} onOpen={setOpenId} />
        ) : (
          <p className="text-[16px] text-[var(--st-text-2)]">
            Hier stehen später deine Sicherungen.
          </p>
        )}
      </AdminBlock>

      <AdminBlock
        id="admin-backup-move"
        title="Sicherungen herunterladen"
        hint="Lade regelmäßig eine Sicherung herunter. Fällt der Datenträger aus, hilft nur eine Kopie an einem anderen Ort."
      >
        <div className="space-y-4">
          <p className="max-w-[60ch] text-[16px]">
            Gesichert werden {isStandalone() ? '' : 'Konten, '}Playlists,
            Favoriten, Verlauf und Einstellungen. Deine Musikdateien sind nicht
            dabei, sie sichert Sonora nie mit.
          </p>
          <p className="max-w-[60ch] text-[15px] text-[var(--st-text-2)]">
            Der Ordner ist{' '}
            <span className="font-semibold [overflow-wrap:anywhere] text-[var(--st-text)]">
              {data.directory}
            </span>
            . Auf einem neuen {isStandalone() ? 'Computer' : 'Server'} lädst du
            hier eine heruntergeladene Sicherung hoch und stellst sie wieder
            her.
          </p>
          <input
            ref={fileInput}
            type="file"
            accept=".gz,.db"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              void run('upload', () => sonoraApi.adminUploadBackup(file), [
                KEY,
              ]);
            }}
          />
          <Button
            variant="secondary"
            disabled={isBusy}
            onClick={() => fileInput.current?.click()}
          >
            {busy === 'upload' ? 'Wird hochgeladen' : 'Sicherung hochladen'}
          </Button>
        </div>
      </AdminBlock>

      {opened && !rewinding ? (
        <BackupSheet
          key={opened.id}
          backup={opened}
          canRestore={data.canRestore}
          onClose={() => {
            setOpenId(null);
          }}
          onRestore={() => {
            setRewinding({ backup: opened, bootId: data.bootId });
            void run(
              'restore',
              () => sonoraApi.adminRestoreBackup(opened.id),
              [],
            ).then((ok) => {
              if (!ok) setRewinding(null);
            });
          }}
        />
      ) : null}
      {rewinding ? <Rewinding {...rewinding} /> : null}
    </div>
  );
}
