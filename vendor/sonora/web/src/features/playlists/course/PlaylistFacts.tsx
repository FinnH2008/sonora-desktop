import type { Track } from '@sonora/core';
import { motion, useReducedMotion } from 'motion/react';
import { type CSSProperties, type ReactNode, useMemo } from 'react';
import { SPRING, staggerDelay } from '../../../studio/motion.js';
import { trackCoverUrl } from '../playlist-helpers.js';
import {
  type CourseFilter,
  type CourseGroup,
  type FeatureMap,
  findTransitions,
  keySpot,
} from './course-model.js';

const MAX_RECORDS = 36;
const MAX_ARTISTS = 4;

export function isSameFilter(
  a: CourseFilter | null,
  b: CourseFilter | null,
): boolean {
  return a?.kind === b?.kind && a?.key === b?.key;
}

function Fact({ title, children }: { title: string; children: ReactNode }) {
  return (
    <motion.section
      aria-label={title}
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true }}
      transition={SPRING.soft}
      className="pc-fact"
    >
      <h3>{title}</h3>
      {children}
    </motion.section>
  );
}

interface PickProps {
  groups: readonly CourseGroup[];
  filter: CourseFilter | null;
  onFilter: (filter: CourseFilter | null) => void;
}

/** Schmale Streifen der Cover, wie Plattenrücken in einer Kiste. */
function Records({
  tracks,
  count,
}: {
  tracks: readonly Track[];
  count: number;
}) {
  const step = Math.max(1, tracks.length / count);
  const picked = Array.from(
    { length: Math.min(count, tracks.length) },
    (_, index) => tracks[Math.floor(index * step)],
  );
  return (
    <span aria-hidden="true" className="pc-crate__records">
      {picked.map((track, index) => {
        const src = track ? trackCoverUrl(track, '128') : null;
        return src ? (
          <img key={index} src={src} alt="" loading="lazy" decoding="async" />
        ) : (
          <span key={index} />
        );
      })}
    </span>
  );
}

function Crate({ groups, filter, onFilter }: PickProps) {
  const total = groups.reduce((sum, group) => sum + group.tracks.length, 0);
  return (
    <Fact title="Aus welcher Zeit">
      <div className="pc-crate">
        {groups.map((group) => {
          const isActive = isSameFilter(filter, group);
          const count = group.tracks.length;
          return (
            <button
              key={group.key}
              type="button"
              aria-pressed={isActive}
              aria-label={`${group.label}, ${String(count)} Titel`}
              data-aside={filter?.kind === 'decade' && !isActive}
              onClick={() => {
                onFilter(isActive ? null : group);
              }}
              style={{ '--pc-share': count } as CSSProperties}
              className="st-focus"
            >
              <Records
                tracks={group.tracks}
                count={Math.max(1, Math.round((count / total) * MAX_RECORDS))}
              />
              <span aria-hidden="true" className="pc-crate__label">
                {group.shortLabel}
                <small>{count}</small>
              </span>
            </button>
          );
        })}
      </div>
    </Fact>
  );
}

function Artists({ groups, filter, onFilter }: PickProps) {
  const reduceMotion = useReducedMotion() ?? false;
  const most = groups[0]?.tracks.length ?? 1;
  const shown = groups
    .filter((group) => group.tracks.length > 1)
    .slice(0, MAX_ARTISTS);
  const others = groups.length - shown.length;
  return (
    <Fact title="Wer dabei ist">
      <div className="mt-2 flex-1">
        {shown.map((group, index) => {
          const isActive = isSameFilter(filter, group);
          const count = group.tracks.length;
          const withCover = group.tracks.find((track) => track.coverArtPath);
          const src = withCover ? trackCoverUrl(withCover, '128') : null;
          return (
            <button
              key={group.key}
              type="button"
              aria-pressed={isActive}
              data-aside={filter?.kind === 'artist' && !isActive}
              onClick={() => {
                onFilter(isActive ? null : group);
              }}
              className="st-focus pc-artist rounded-lg"
            >
              {src ? (
                <img src={src} alt="" loading="lazy" decoding="async" />
              ) : (
                <span className="pc-artist__blank" />
              )}
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-3 text-[14px]">
                  <span className="truncate font-medium">{group.label}</span>
                  <span className="st-tabular text-[13px] text-[var(--st-text-2)]">
                    {count}
                  </span>
                </span>
                <motion.span
                  aria-hidden="true"
                  className="pc-artist__bar"
                  initial={reduceMotion ? false : { scaleX: 0 }}
                  whileInView={{ scaleX: count / most }}
                  viewport={{ once: true }}
                  transition={{
                    ...SPRING.glide,
                    delay: staggerDelay(index, 0.08),
                  }}
                />
              </span>
            </button>
          );
        })}
      </div>
      {others > 0 ? (
        <p className="text-[13px] text-[var(--st-text-2)]">
          {others === 1 ? 'Und noch jemand' : `Und ${String(others)} weitere`}
        </p>
      ) : null}
    </Fact>
  );
}

/** Der Weg der Playlist durch die Tonarten, auf dem Quintenzirkel. */
function Transitions({
  tracks,
  features,
  better,
  canUndo,
  isBusy,
  onSmooth,
  onUndo,
}: {
  tracks: readonly Track[];
  features: FeatureMap;
  /** So viele Übergänge passen nach dem Umsortieren, sonst `null`. */
  better: number | null;
  canUndo: boolean;
  isBusy: boolean;
  onSmooth: () => void;
  onUndo: () => void;
}) {
  const transitions = useMemo(
    () => findTransitions(tracks, features),
    [tracks, features],
  );
  const smooth = transitions.filter((item) => item.isSmooth).length;
  const spots = tracks.map((track) => keySpot(features[track.id]));
  const uniqueSpots = [
    ...new Map(
      spots
        .filter((spot) => spot !== null)
        .map((spot) => [`${spot.x.toFixed(1)},${spot.y.toFixed(1)}`, spot]),
    ),
  ];
  return (
    <Fact title="Übergänge">
      <div className="mt-3 flex flex-1 items-center gap-5">
        <svg viewBox="-50 -50 100 100" aria-hidden="true" className="pc-wheel">
          {[29, 43].map((radius) => (
            <circle
              key={radius}
              r={radius}
              fill="none"
              stroke="var(--st-hairline-strong)"
              strokeWidth="0.6"
            />
          ))}
          {transitions.map(({ from, to, isSmooth }) => {
            const a = spots[from];
            const b = spots[to];
            if (!a || !b) return null;
            return (
              <line
                key={`${String(from)}-${String(a.x)}-${String(b.y)}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                data-smooth={isSmooth}
                style={{
                  animationDelay: `${String(staggerDelay(from, 0.02, 0.7))}s`,
                }}
              />
            );
          })}
          {uniqueSpots.map(([key, spot]) => (
            <circle
              key={key}
              cx={spot.x}
              cy={spot.y}
              r="2.6"
              fill="var(--st-text)"
            />
          ))}
        </svg>
        <p className="min-w-0 text-[14px] leading-snug text-[var(--st-text-2)]">
          <span className="st-display st-tabular block text-[34px] font-bold leading-none text-[var(--st-text)]">
            {smooth}
          </span>
          von {transitions.length} klingen wie gemischt
        </p>
      </div>
      {canUndo || (better !== null && better > smooth) ? (
        <button
          type="button"
          disabled={isBusy}
          onClick={canUndo ? onUndo : onSmooth}
          className="st-focus mt-3 min-h-11 cursor-pointer rounded-full bg-[var(--st-fill)] px-4 text-[14px] font-semibold disabled:opacity-50"
        >
          {isBusy
            ? 'Wird sortiert …'
            : canUndo
              ? 'Alte Reihenfolge zurückholen'
              : `Umsortieren, dann sind es ${String(better)}`}
        </button>
      ) : null}
    </Fact>
  );
}

/** Drei Einblicke in eine Playlist; Jahrzehnt und Künstler filtern die Liste. */
export function PlaylistFacts({
  tracks,
  features,
  decades,
  artists,
  filter,
  onFilter,
  better,
  canUndo,
  isBusy,
  onSmooth,
  onUndo,
}: {
  tracks: readonly Track[];
  features: FeatureMap;
  decades: readonly CourseGroup[];
  artists: readonly CourseGroup[];
  filter: CourseFilter | null;
  onFilter: (filter: CourseFilter | null) => void;
  better: number | null;
  canUndo: boolean;
  isBusy: boolean;
  onSmooth: () => void;
  onUndo: () => void;
}) {
  const hasTransitions = findTransitions(tracks, features).length >= 2;
  // Kommt jeder nur einmal vor, sagt die Rangliste nichts.
  const hasArtists =
    artists.length >= 2 && (artists[0]?.tracks.length ?? 0) > 1;
  if (decades.length < 2 && !hasArtists && !hasTransitions) return null;
  return (
    <div className="pc-facts">
      {hasArtists ? (
        <Artists groups={artists} filter={filter} onFilter={onFilter} />
      ) : null}
      {decades.length >= 2 ? (
        <Crate groups={decades} filter={filter} onFilter={onFilter} />
      ) : null}
      {hasTransitions ? (
        <Transitions
          tracks={tracks}
          features={features}
          better={better}
          canUndo={canUndo}
          isBusy={isBusy}
          onSmooth={onSmooth}
          onUndo={onUndo}
        />
      ) : null}
    </div>
  );
}
