import type { AudiobookFolder } from '@sonora/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { sonoraApi } from '../../client.js';
import {
  Button,
  FormAlert,
  SegmentedControl,
  Sheet,
  useToast,
} from '../../design-system/components.js';
import { ForwardIcon } from '../../studio/icons.js';
import { isStandalone } from '../../utils/app-features.js';
import { pickFolder } from '../../utils/pick-folder.js';
import { rootName } from '../admin/admin-model.js';
import { HOME_KEY, spokenApi } from './api.js';
import { plural } from './format.js';
import { Loading, Trouble } from './PageParts.js';
import { FolderIcon } from './room-icons.js';

/** Woher die eigenen Hörbücher kommen. */
export function FolderCard({
  folder,
  isAdmin,
}: {
  folder: AudiobookFolder;
  isAdmin: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const scan = useMutation({
    mutationFn: () => spokenApi.refresh(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: HOME_KEY });
    },
    onError: (err) => {
      pushToast(err.message, 'danger');
    },
  });
  // Ohne Server liegen die Bücher auf diesem Rechner, da passt sein Dialog.
  const dialog = isStandalone() ? pickFolder : null;
  const choose = useMutation({
    mutationFn: async (open: NonNullable<typeof pickFolder>) => {
      const path = await open();
      if (path !== null) await spokenApi.setFolder(path);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: HOME_KEY });
    },
    onError: (err) => {
      pushToast(err.message, 'danger');
    },
  });
  const forget = useMutation({
    mutationFn: () => spokenApi.setFolder(null),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: HOME_KEY });
    },
    onError: (err) => {
      pushToast(err.message, 'danger');
    },
  });
  if (!isAdmin && folder.bookCount > 0) return null;
  const isUnset = isStandalone() && !folder.isReadable;
  return (
    <section className="kk-folder" aria-label="Eigene Hörbücher">
      <span className="kk-folder__icon">
        <FolderIcon size={24} />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="kk-serif text-[20px] leading-tight">Eigene Hörbücher</h2>
        <p className="mt-1 text-[15px] text-[var(--st-text-2)]">
          {folder.isScanning
            ? 'Der Ordner wird gerade gelesen …'
            : folder.bookCount > 0
              ? `${plural(folder.bookCount, 'Buch', 'Bücher')} aus dem Ordner `
              : isUnset
                ? 'Wähle den Ordner mit deinen Hörbüchern, am besten ein Unterordner pro Buch.'
                : folder.isReadable
                  ? 'Leg deine Hörbücher in diesen Ordner, am besten ein Unterordner pro Buch: '
                  : isAdmin
                    ? 'Diesen Ordner gibt es noch nicht: '
                    : 'Dafür ist noch kein Ordner eingerichtet.'}
          {!folder.isScanning && !isUnset && (isAdmin || folder.isReadable) ? (
            <code className="kk-path">{folder.path}</code>
          ) : null}
        </p>
        {!folder.isReadable && isAdmin && !isStandalone() ? (
          <p className="mt-2 text-[14px] text-[var(--st-text-2)]">
            In Portainer trägst du ihn als Umgebungsvariable{' '}
            <code className="kk-path">AUDIOBOOKS_HOST_PATH</code> ein, zum
            Beispiel <code className="kk-path">/srv/hoerbuecher</code>. Dafür
            braucht der Stack die aktuelle docker-compose.yml. Oder du wählst
            hier einen Ordner aus, den Sonora schon sieht.
          </p>
        ) : null}
        {isAdmin ? (
          <div className="mt-4 flex flex-wrap gap-2.5">
            <button
              type="button"
              className="kk-quiet st-focus"
              disabled={choose.isPending}
              onClick={() => {
                if (dialog) choose.mutate(dialog);
                else setIsOpen(true);
              }}
            >
              Ordner wählen
            </button>
            {folder.isReadable ? (
              <button
                type="button"
                className="kk-quiet st-focus"
                disabled={scan.isPending || folder.isScanning}
                onClick={() => {
                  scan.mutate();
                }}
              >
                Neu einlesen
              </button>
            ) : null}
            {dialog && folder.isReadable ? (
              <button
                type="button"
                className="kk-quiet st-focus"
                disabled={forget.isPending}
                onClick={() => {
                  forget.mutate();
                }}
              >
                Ordner entfernen
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {isAdmin ? (
        <FolderPicker
          open={isOpen}
          onClose={() => {
            setIsOpen(false);
          }}
        />
      ) : null}
    </section>
  );
}

function FolderPicker({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [chosenRoot, setChosenRoot] = useState<string | null>(null);
  const [subpath, setSubpath] = useState('');
  const roots = useQuery({
    queryKey: ['admin', 'fs-roots'],
    queryFn: () => sonoraApi.adminDiscoverFsRoots(),
    enabled: open,
  });
  const readable = (roots.data?.roots ?? []).filter(
    (root) => root.exists && root.readable,
  );
  const rootId = chosenRoot ?? readable[0]?.id;
  const browse = useQuery({
    queryKey: ['admin', 'fs-browse', rootId, subpath],
    queryFn: () => sonoraApi.adminBrowseFs(subpath, rootId),
    enabled: open && rootId !== undefined,
  });
  const save = useMutation({
    mutationFn: (path: string | null) => spokenApi.setFolder(path),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: HOME_KEY });
      pushToast('Der Ordner wird jetzt gelesen', 'success');
      onClose();
    },
  });
  const folder = browse.data;
  const parent = folder?.parentRelativePath ?? null;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Ordner für Hörbücher"
      subtitle="Was darin liegt, erscheint nicht mehr in der Musik."
      footer={
        <div className="flex gap-2.5 px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] pt-3 sm:px-6">
          <Button
            variant="secondary"
            disabled={save.isPending}
            onClick={() => {
              save.mutate(null);
            }}
          >
            Vorgabe
          </Button>
          <Button
            fullWidth
            disabled={!folder || save.isPending}
            onClick={() => {
              if (folder) save.mutate(folder.currentPath);
            }}
          >
            Diesen Ordner nehmen
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {save.isError ? <FormAlert message={save.error.message} /> : null}
        {readable.length > 1 && rootId ? (
          <SegmentedControl
            ariaLabel="Speicherort"
            size="sm"
            value={rootId}
            onChange={(next) => {
              setChosenRoot(next);
              setSubpath('');
            }}
            options={readable.map((root) => ({
              value: root.id,
              label: rootName(root),
            }))}
          />
        ) : null}
        {folder ? (
          <p className="kk-path [overflow-wrap:anywhere]">
            {folder.currentPath}
          </p>
        ) : null}
        {browse.isPending ? <Loading /> : null}
        {browse.isError ? (
          <Trouble
            error={browse.error}
            onRetry={() => {
              void browse.refetch();
            }}
          />
        ) : null}
        {folder ? (
          <ul>
            {parent !== null ? (
              <li>
                <button
                  type="button"
                  className="kk-chapter st-focus"
                  onClick={() => {
                    setSubpath(parent);
                  }}
                >
                  <span className="kk-chapter__number">↑</span>
                  Eine Ebene hoch
                </button>
              </li>
            ) : null}
            {folder.directories.map((directory) => (
              <li key={directory.relativePath}>
                <button
                  type="button"
                  className="kk-chapter st-focus"
                  onClick={() => {
                    setSubpath(directory.relativePath);
                  }}
                >
                  <span className="kk-chapter__number">
                    <FolderIcon size={18} />
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    {directory.name}
                  </span>
                  <ForwardIcon size={16} />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Sheet>
  );
}
