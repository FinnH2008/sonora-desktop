import type { OccasionId } from '@sonora/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { sonoraApi } from '../../client.js';
import { AirPlayAudioIcon, PlusIcon } from '../../components/StudioIcons.js';
import {
  ErrorState,
  SegmentedControl,
} from '../../design-system/components.js';
import { usePlayer } from '../../player/PlayerContext.js';
import {
  DetailHero,
  HeroPlayButton,
  HeroRoundButton,
} from '../../studio/CatalogParts.js';
import { PlayIcon, ShuffleIcon } from '../../studio/icons.js';
import {
  describeTracks,
  type PlaylistUi,
  trackCoverUrl,
} from '../playlists/playlist-helpers.js';
import { PlaylistDetailSkeleton } from '../playlists/PlaylistDetail.js';
import { PlaylistExperience } from '../playlists/course/PlaylistExperience.js';
import { SaveTracksSheet } from '../playlists/PlaylistParts.js';
import { useUpnpCast } from '../remote/UpnpCastContext.js';
import { useOccasionChoice } from './occasion-choice.js';
import {
  describeOccasionMix,
  lastsUntil,
  occasionSongs,
} from './occasion-text.js';
import { OccasionCover, occasionWash } from './OccasionScene.js';

/** Musik für ein Fest aus der eigenen Mediathek, neu gemischt so oft man will. */
export function OccasionDetail({
  occasionId,
  libraryId,
  ui,
  onSaved,
}: {
  occasionId: OccasionId;
  libraryId?: string | undefined;
  ui: PlaylistUi;
  onSaved: (playlistId: string) => void;
}) {
  const player = usePlayer();
  const { openCastDrawer } = useUpnpCast();
  const [saveOpen, setSaveOpen] = useState(false);
  const [choice, setChoice] = useOccasionChoice(occasionId);
  const { mix, onlyMatches } = choice;
  const detailQuery = useQuery({
    queryKey: [
      'catalog',
      'occasion',
      occasionId,
      libraryId ?? 'all',
      mix,
      onlyMatches,
    ],
    queryFn: () =>
      sonoraApi.getOccasion(occasionId, {
        libraryId,
        mix,
        only: onlyMatches ? 'matches' : undefined,
      }),
    staleTime: 5 * 60_000,
    // Die alte Mischung bleibt liegen, bis die neue da ist.
    placeholderData: keepPreviousData,
  });

  if (detailQuery.isLoading) return <PlaylistDetailSkeleton />;
  if (!detailQuery.data) {
    return (
      <ErrorState
        title="Diese Playlist lässt sich nicht öffnen"
        onRetry={() => {
          void detailQuery.refetch();
        }}
      />
    );
  }

  const { occasion, tracks } = detailQuery.data;
  const meta = ui.buildMeta(tracks);
  const firstCover = tracks.find((track) => track.coverArtPath);
  const isEmpty = tracks.length === 0;
  const isMixing = detailQuery.isPlaceholderData;
  const durationMs = tracks.reduce((sum, track) => sum + track.durationMs, 0);
  const canPickMatches =
    occasion.matchCount !== undefined &&
    occasion.matchCount > 0 &&
    (onlyMatches || occasion.matchCount < occasion.trackCount);

  return (
    <div className="space-y-8">
      <DetailHero
        title={occasion.name}
        coverSubtitle={occasion.description}
        coverSrc={firstCover ? trackCoverUrl(firstCover, '512') : null}
        wash={occasionWash(occasion.id)}
        cover={<OccasionCover id={occasion.id} mix={mix} />}
        meta={isEmpty ? '' : describeTracks(tracks)}
        actions={
          <>
            <HeroPlayButton
              label="Abspielen"
              icon={<PlayIcon size={19} />}
              disabled={isEmpty}
              onClick={() => {
                player.playTrackList(tracks, 0, meta);
              }}
            />
            <HeroPlayButton
              label="Neu mischen"
              tone="soft"
              icon={
                // Auf dem Handy reicht der Platz nur für die Worte.
                <span className="max-sm:hidden">
                  <ShuffleIcon size={19} />
                </span>
              }
              disabled={isEmpty || isMixing}
              onClick={() => {
                setChoice({ mix: (mix + 1) % 10_000 });
              }}
            />
            {isEmpty ? null : (
              <>
                <HeroRoundButton
                  label="Als Playlist sichern"
                  onClick={() => {
                    setSaveOpen(true);
                  }}
                >
                  <PlusIcon className="h-5 w-5" />
                </HeroRoundButton>
                <HeroRoundButton
                  label="Auf Lautsprecher spielen"
                  onClick={() => {
                    openCastDrawer({
                      trackIds: tracks.map((track) => track.id),
                      label: occasion.name,
                    });
                  }}
                >
                  <AirPlayAudioIcon className="h-5 w-5" />
                </HeroRoundButton>
              </>
            )}
          </>
        }
      >
        <p className="mx-auto mt-3 max-w-[56ch] text-[15px] leading-relaxed text-[var(--st-text-2)] sm:mx-0">
          {describeOccasionMix(occasion)}
          {durationMs > 60 * 60_000
            ? ` Startest du jetzt, läuft die Musik bis etwa ${lastsUntil(durationMs, new Date())}.`
            : ''}
        </p>
      </DetailHero>
      {canPickMatches ? (
        <SegmentedControl
          ariaLabel="Was hineinkommt"
          value={onlyMatches ? 'matches' : 'evening'}
          options={[
            { value: 'evening', label: 'Ganzer Abend' },
            {
              value: 'matches',
              label: `Nur ${occasionSongs(occasion.id)}`,
            },
          ]}
          onChange={(value) => {
            setChoice({ onlyMatches: value === 'matches' });
          }}
        />
      ) : null}
      {isEmpty ? (
        <p className="text-center text-[15px] text-[var(--st-text-2)] sm:text-left">
          In deiner Mediathek passt noch kein Titel dazu.
        </p>
      ) : (
        <PlaylistExperience
          label={`Titel für ${occasion.name}`}
          tracks={tracks}
          ui={ui}
          listKey={`${String(mix)}-${String(onlyMatches)}-${String(isMixing)}`}
          isRefreshing={isMixing}
        />
      )}
      <SaveTracksSheet
        open={saveOpen}
        suggestedName={`${occasion.name} ${String(new Date().getFullYear())}`}
        description={occasion.description}
        tracks={tracks}
        onClose={() => {
          setSaveOpen(false);
        }}
        onSaved={onSaved}
      />
    </div>
  );
}
