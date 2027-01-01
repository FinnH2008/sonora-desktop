import './collections.css';
import type { CollectionEntityType } from '@sonora/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { type FormEvent, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { CheckIcon } from '../../components/StudioIcons.js';
import {
  Button,
  Input,
  Sheet,
  Skeleton,
} from '../../design-system/components.js';
import { useToast } from '../../design-system/toast.js';
import { HeroRoundButton } from '../../studio/CatalogParts.js';
import { SPRING } from '../../studio/motion.js';

export interface CollectTarget {
  entityType: CollectionEntityType;
  entityId: string;
  title: string;
  src: string | null;
}

/** Eine Mappe; liegt etwas Neues darin, fliegt das Cover hinein. */
export function Folder({
  src,
  isFilled,
  isRound = false,
}: {
  src: string | null;
  isFilled: boolean;
  isRound?: boolean;
}) {
  return (
    <motion.span
      aria-hidden="true"
      className="cl-folder"
      animate={isFilled ? { scale: [1, 1, 1.18, 1] } : { scale: 1 }}
      transition={{ duration: 0.75, times: [0, 0.6, 0.8, 1] }}
    >
      <span className="cl-folder__back" />
      {isFilled ? (
        <motion.span
          className={`cl-folder__card ${isRound ? 'rounded-full' : ''}`}
          style={{ backgroundImage: src ? `url("${src}")` : undefined }}
          initial={{ x: 130, y: -54, scale: 1.9, rotate: 28, opacity: 0 }}
          animate={{
            x: [130, 30, 0],
            y: [-54, -40, 0],
            scale: [1.9, 1.3, 1],
            rotate: [28, -8, -4],
            opacity: 1,
          }}
          transition={{ duration: 0.65, ease: [0.4, 0, 0.2, 1] }}
        />
      ) : null}
      <span className="cl-folder__front">
        {isFilled ? <CheckIcon className="h-3.5 w-3.5" /> : null}
      </span>
    </motion.span>
  );
}

/** Alle Sammlungen zum Antippen, und unten gleich eine neue. */
export function CollectionShelf({ target }: { target: CollectTarget }) {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [filled, setFilled] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState('');
  const collectionsQuery = useQuery({
    queryKey: ['collections'],
    queryFn: () => sonoraApi.listCollections(),
  });
  const collections = collectionsQuery.data?.collections ?? [];

  async function put(key: string, load: () => Promise<string>) {
    setBusy(key);
    try {
      const id = await load();
      await sonoraApi.addCollectionItem(id, {
        entityType: target.entityType,
        entityId: target.entityId,
      });
      await queryClient.invalidateQueries({ queryKey: ['collections'] });
      setFilled((current) => new Set(current).add(id));
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : 'Das ließ sich nicht in die Sammlung legen',
        'danger',
      );
    } finally {
      setBusy(null);
    }
  }

  function create(event: FormEvent) {
    event.preventDefault();
    void put('new', async () => {
      const { collection } = await sonoraApi.createCollection({
        name: name.trim(),
        isPublic: true,
      });
      setName('');
      return collection.id;
    });
  }

  if (collectionsQuery.isLoading) return <Skeleton className="h-16 w-full" />;

  return (
    <div className="space-y-3">
      <ul className="cl-shelf">
        {collections.map((collection) => {
          const isFilled = filled.has(collection.id);
          return (
            <li key={collection.id}>
              <button
                type="button"
                className="cl-shelf__row st-focus"
                disabled={isFilled || busy !== null}
                onClick={() => {
                  void put(collection.id, () => Promise.resolve(collection.id));
                }}
              >
                <Folder
                  src={target.src}
                  isFilled={isFilled}
                  isRound={target.entityType === 'artist'}
                />
                <span className="min-w-0 flex-1 truncate">
                  {collection.name}
                </span>
                <motion.span
                  key={isFilled ? 'in' : 'out'}
                  initial={{ opacity: 0, x: 8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={SPRING.soft}
                  className="cl-shelf__hint"
                >
                  {isFilled ? 'Liegt drin' : 'Hineinlegen'}
                </motion.span>
              </button>
            </li>
          );
        })}
      </ul>
      <form onSubmit={create} className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Input
            label="Neue Sammlung"
            placeholder="Name, zum Beispiel Regentage"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </div>
        <Button
          type="submit"
          variant="secondary"
          disabled={name.trim() === '' || busy !== null}
        >
          Anlegen
        </Button>
      </form>
    </div>
  );
}

/** Der Knopf auf Album- und Künstlerseite, samt Blatt. */
export function CollectButton({ target }: { target: CollectTarget }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <HeroRoundButton
        label="In Sammlung legen"
        onClick={() => {
          setOpen(true);
        }}
      >
        <svg
          viewBox="0 0 24 24"
          className="h-5 w-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2.5h7.5A2.5 2.5 0 0 1 21 10v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17Z" />
          <path d="M12 11.5v5M9.5 14h5" />
        </svg>
      </HeroRoundButton>
      <Sheet
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        title="In Sammlung legen"
        subtitle={target.title}
      >
        <CollectionShelf target={target} />
      </Sheet>
    </>
  );
}
