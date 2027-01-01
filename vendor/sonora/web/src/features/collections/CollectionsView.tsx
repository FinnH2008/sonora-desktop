import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { sonoraApi } from '../../client.js';
import { PlusIcon } from '../../components/StudioIcons.js';
import {
  Button,
  ErrorState,
  Skeleton,
} from '../../design-system/components.js';
import type { CatalogSharedProps } from '../catalog/catalogTypes.js';
import { CollectionDetail } from './CollectionDetail.js';
import { CollectionFormSheet } from './CollectionForm.js';
import { CollectionIdeas, CollectionStory } from './CollectionStory.js';
import { CollectionTile } from './CollectionTile.js';

export interface CollectionsViewProps extends CatalogSharedProps {
  currentUserId: string;
  collectionId: string | null;
  onOpenCollection: (
    collectionId: string | null,
    options?: { replace?: boolean },
  ) => void;
}

/** Sammlungen: jede ist ein Fächer aus ihren eigenen Covern. */
export function CollectionsView({
  currentUserId,
  collectionId,
  onOpenCollection,
  ...shared
}: CollectionsViewProps) {
  const [formOpen, setFormOpen] = useState(false);
  const collectionsQuery = useQuery({
    queryKey: ['collections'],
    queryFn: () => sonoraApi.listCollections(),
  });

  if (collectionId) {
    return (
      <CollectionDetail
        key={collectionId}
        collectionId={collectionId}
        currentUserId={currentUserId}
        libraryId={shared.libraryId}
        ui={{
          playlists: shared.playlists,
          favoriteTrackIds: shared.favoriteTrackIds,
          onToggleFavoriteTrack: (trackId) => {
            shared.onToggleFavorite('track', trackId);
          },
          onAddTrackToPlaylist: shared.onAddTrackToPlaylist,
          onSelectAlbum: shared.onSelectAlbum,
          onSelectArtist: shared.onSelectArtist,
        }}
        onDeleted={() => {
          onOpenCollection(null, { replace: true });
        }}
      />
    );
  }

  const collections = collectionsQuery.data?.collections ?? [];
  const names = new Set(collections.map(({ name }) => name));

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between gap-3">
        <h1 className="st-display text-[32px] font-bold leading-[1.08] sm:text-[44px]">
          Sammlungen
        </h1>
        {collections.length > 0 ? (
          <Button
            variant="secondary"
            aria-label="Neue Sammlung"
            onClick={() => {
              setFormOpen(true);
            }}
          >
            <PlusIcon className="h-4 w-4" />
            <span>Neu</span>
          </Button>
        ) : null}
      </div>
      {collectionsQuery.isLoading ? (
        <div className="cl-grid">
          <Skeleton className="aspect-[1.2] w-full rounded-[20px]" count={4} />
        </div>
      ) : collectionsQuery.isError ? (
        <ErrorState
          title="Deine Sammlungen lassen sich gerade nicht laden"
          onRetry={() => {
            void collectionsQuery.refetch();
          }}
        />
      ) : collections.length === 0 ? (
        <div className="flex flex-col items-center gap-6 py-2">
          <CollectionStory />
          <h2 className="st-display text-[22px] font-bold">
            Fang mit einer davon an
          </h2>
          <CollectionIdeas taken={names} onCreated={onOpenCollection} />
          <Button
            variant="secondary"
            onClick={() => {
              setFormOpen(true);
            }}
          >
            <PlusIcon className="h-4 w-4" />
            <span>Eigene Sammlung</span>
          </Button>
        </div>
      ) : (
        <>
          <div className="cl-grid">
            {collections.map((collection, index) => (
              <CollectionTile
                key={collection.id}
                collection={collection}
                index={index}
                onOpen={() => {
                  onOpenCollection(collection.id);
                }}
              />
            ))}
          </div>
          {collections.length < 4 ? (
            <CollectionIdeas taken={names} onCreated={onOpenCollection} />
          ) : null}
        </>
      )}
      <CollectionFormSheet
        open={formOpen}
        collection={null}
        onClose={() => {
          setFormOpen(false);
        }}
        onSaved={(collection) => {
          setFormOpen(false);
          onOpenCollection(collection.id);
        }}
      />
    </div>
  );
}
