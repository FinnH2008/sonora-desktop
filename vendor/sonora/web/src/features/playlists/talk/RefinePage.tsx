import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { sonoraApi } from '../../../client.js';
import { ErrorState } from '../../../design-system/components.js';
import { PlaylistDetailSkeleton } from '../PlaylistDetail.js';
import type { PlaylistUi } from '../playlist-helpers.js';
import type { PlaylistRoute } from '../playlist-routes.js';
import { playlistDetailKey } from '../PlaylistEditor.js';
import { PlaylistTalk } from './PlaylistTalk.js';
import { MAX_TALK_TRACKS, useTalk } from './takes.js';

/** Eine gesicherte Playlist im Gespräch mit der KI ändern. */
export function RefinePage({
  playlistId,
  currentUserId,
  ui,
  onSaved,
}: {
  playlistId: string;
  currentUserId: string;
  ui: PlaylistUi;
  onSaved: (route: PlaylistRoute) => void;
}) {
  const { talk, setTalk } = useTalk(playlistId);
  const detailQuery = useQuery({
    queryKey: playlistDetailKey(playlistId),
    queryFn: () => sonoraApi.getPlaylist(playlistId),
  });
  const { data: detail } = detailQuery;
  const isStale = detail && talk?.basedOn !== detail.playlist.updatedAt;

  useEffect(() => {
    if (!detail || !isStale) return;
    const { playlist, entries } = detail;
    setTalk({
      title: playlist.name,
      description: playlist.description ?? '',
      basedOn: playlist.updatedAt,
      currentId: 1,
      takes: [
        {
          id: 1,
          said: 'So ist sie jetzt',
          reply: `Was soll an „${playlist.name}“ anders werden?`,
          tracks: [
            ...new Map(
              entries.map(({ track }) => [track.id, track] as const),
            ).values(),
          ].slice(0, MAX_TALK_TRACKS),
          addedIds: [],
        },
      ],
    });
    // Nur eine geänderte Playlist beginnt das Gespräch von vorn.
  }, [detail, isStale]);

  if (detailQuery.isError) {
    return (
      <ErrorState
        title="Diese Playlist lässt sich nicht öffnen"
        message="Sie wurde gelöscht oder ist nicht für dich freigegeben."
        onRetry={() => {
          void detailQuery.refetch();
        }}
      />
    );
  }
  if (!detail || !talk || isStale) return <PlaylistDetailSkeleton />;
  const { id, name, ownerUserId } = detail.playlist;
  return (
    <PlaylistTalk
      talk={talk}
      ui={ui}
      savedAs={ownerUserId === currentUserId ? { id, name } : undefined}
      onChange={setTalk}
      onSaved={onSaved}
    />
  );
}
