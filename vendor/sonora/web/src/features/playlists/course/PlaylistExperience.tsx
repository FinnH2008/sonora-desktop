import type { Track } from '@sonora/core';
import { AnimatePresence, motion } from 'motion/react';
import { useMemo, useState } from 'react';
import { CloseIcon } from '../../../components/StudioIcons.js';
import { usePlayer } from '../../../player/PlayerContext.js';
import { SPRING } from '../../../studio/motion.js';
import { sortPlaylistEntriesHarmonically } from '../harmonic-sort.js';
import type { PlaylistUi } from '../playlist-helpers.js';
import { PlaylistTrackList } from '../PlaylistParts.js';
import './course.css';
import {
  buildSkyline,
  type CourseFilter,
  type CourseMeasure,
  emberColor,
  findTransitions,
  groupArtists,
  groupDecades,
} from './course-model.js';
import { PlaylistCourse } from './PlaylistCourse.js';
import { isSameFilter, PlaylistFacts } from './PlaylistFacts.js';
import { useCourseData } from './use-course-data.js';

/** Ab hier hat eine Playlist einen Verlauf. */
const MIN_COURSE_TRACKS = 3;

/** Verlauf, Einblicke und Titelliste einer Playlist. */
export function PlaylistExperience({
  label,
  tracks,
  ui,
  badges,
  listKey,
  measure,
  isRefreshing = false,
  onReorder,
}: {
  label: string;
  tracks: readonly Track[];
  ui: PlaylistUi;
  badges?: readonly (string | null)[] | undefined;
  /** Neuer Schlüssel: Die Titelliste erscheint frisch, der Verlauf wandelt sich. */
  listKey?: string | undefined;
  /** Was der Verlauf zuerst zeigt. */
  measure?: CourseMeasure | undefined;
  isRefreshing?: boolean | undefined;
  /** Nur wer die Playlist ändern darf: neue Reihenfolge als alte Plätze. */
  onReorder?: ((order: number[]) => Promise<void>) | undefined;
}) {
  const player = usePlayer();
  const [filter, setFilter] = useState<CourseFilter | null>(null);
  const [isSorting, setIsSorting] = useState(false);
  /** Der Weg zurück, solange die umsortierte Liste unverändert ist. */
  const [undo, setUndo] = useState<{
    orderKey: string;
    order: number[];
  } | null>(null);
  const { course, features, years, isLoading } = useCourseData(tracks);
  const meta = ui.buildMeta(tracks);
  const decades = useMemo(() => groupDecades(tracks, years), [tracks, years]);
  const artists = useMemo(() => groupArtists(tracks), [tracks]);
  // Nach dem Neumischen kann die Auswahl verschwunden sein.
  const group = useMemo(
    () => [...decades, ...artists].find((item) => isSameFilter(item, filter)),
    [artists, decades, filter],
  );
  const groupIds = useMemo(
    () => (group ? new Set(group.tracks.map((track) => track.id)) : null),
    [group],
  );
  const rows = tracks
    .map((track, index) => ({ track, badge: badges?.[index] ?? null, index }))
    .filter(({ track }) => groupIds === null || groupIds.has(track.id));

  const canReorder = onReorder !== undefined;
  const sorted = useMemo(
    () =>
      canReorder
        ? sortPlaylistEntriesHarmonically(
            tracks.map((track, index) => ({
              entryId: String(index),
              trackId: track.id,
              track,
              index,
            })),
            features,
          )
        : null,
    [canReorder, features, tracks],
  );
  const better = sorted
    ? findTransitions(
        sorted.map((item) => item.track),
        features,
      ).filter((item) => item.isSmooth).length
    : null;

  const orderKey = tracks.map((track) => track.id).join();
  const canUndo = undo?.orderKey === orderKey;

  async function applyOrder(order: number[], isUndo: boolean) {
    if (!onReorder) return;
    setIsSorting(true);
    try {
      await onReorder(order);
      setUndo(
        isUndo
          ? null
          : {
              orderKey: order.map((index) => tracks[index]?.id).join(),
              order: order.map((_, place) => order.indexOf(place)),
            },
      );
    } finally {
      setIsSorting(false);
    }
  }

  const playingIndex = tracks.findIndex(
    (track) => track.id === player.currentItem?.track.id,
  );
  const skyline = useMemo(() => buildSkyline(course.stops, 'tempo'), [course]);
  const band = rows
    .map(({ index }) => {
      const height = skyline?.heights[index] ?? null;
      return height === null ? 'var(--st-fill)' : emberColor(height);
    })
    .join(', ');

  return (
    <div className="space-y-6">
      {tracks.length >= MIN_COURSE_TRACKS ? (
        <>
          <PlaylistCourse
            course={course}
            isLoading={isLoading}
            playingIndex={playingIndex}
            isPlaying={player.isPlaying}
            marked={groupIds}
            initialMeasure={measure}
            onPlay={(index) => {
              player.playTrackList([...tracks], index, meta);
            }}
          />
          <PlaylistFacts
            tracks={tracks}
            features={features}
            decades={decades}
            artists={artists}
            filter={group ?? null}
            onFilter={setFilter}
            better={better}
            canUndo={canUndo}
            isBusy={isSorting}
            onSmooth={() => {
              if (!sorted) return;
              void applyOrder(
                sorted.map((item) => item.index),
                false,
              );
            }}
            onUndo={() => {
              if (undo) void applyOrder(undo.order, true);
            }}
          />
        </>
      ) : null}
      <AnimatePresence initial={false}>
        {group ? (
          <motion.button
            key={group.key}
            type="button"
            aria-label={`Auswahl ${group.label} aufheben`}
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            whileTap={{ scale: 0.94 }}
            transition={SPRING.bouncy}
            onClick={() => {
              setFilter(null);
            }}
            className="st-focus flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-[var(--st-text)] px-4 text-[14px] font-semibold text-[var(--st-bg)]"
          >
            {group.label}
            <span className="st-tabular font-normal opacity-70">
              {rows.length} Titel
            </span>
            <CloseIcon className="h-4 w-4" />
          </motion.button>
        ) : null}
      </AnimatePresence>
      <div
        key={`${listKey ?? ''}-${group?.key ?? ''}`}
        aria-busy={isRefreshing}
        className={`pc-list transition-opacity duration-300 ${
          isRefreshing ? 'pointer-events-none opacity-35' : ''
        }`}
      >
        {skyline && rows.length > 1 ? (
          <span
            aria-hidden="true"
            className="pc-list__band"
            style={{ background: `linear-gradient(${band})` }}
          />
        ) : null}
        <PlaylistTrackList
          label={label}
          tracks={rows.map(({ track }) => track)}
          badges={rows.map(({ badge }) => badge)}
          tempos={rows.map(({ index }) => course.stops[index]?.bpm ?? null)}
          ui={ui}
        />
      </div>
    </div>
  );
}
