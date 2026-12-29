import type {
  Album,
  PaginatedResponse,
  Playlist,
  SearchResponse,
} from '@sonora/core';
import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import {
  Cover,
  Sheet,
} from '../../../vendor/sonora/web/src/design-system/components.js';
import { SearchIcon } from '../../../vendor/sonora/web/src/studio/icons.js';
import {
  SPRING,
  staggerDelay,
} from '../../../vendor/sonora/web/src/studio/motion.js';
import {
  type DiscPlan,
  type DiscTrack,
  toDiscTrack,
} from '../../shared/disc.js';
import { callDesktop } from '../../shared/desktop-client.js';
import { AskTube } from './AskTube.js';

interface Pick {
  key: string;
  kind: 'album' | 'playlist' | 'favorites' | 'track';
  id: string;
  title: string;
  subtitle: string;
  cover: string | null;
  track?: DiscTrack;
}

const KINDS: Record<Pick['kind'], string> = {
  favorites: 'Deine Favoriten',
  playlist: 'Playlists',
  album: 'Alben',
  track: 'Titel',
};

async function read<T>(address: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(address, { signal });
  if (!response.ok) throw new Error('Deine Musik antwortet nicht.');
  return (await response.json()) as T;
}

function describeAlbum({ releaseYear }: Album): string {
  return releaseYear ? `Album, ${String(releaseYear)}` : 'Album';
}

function coverOf(id: string, has: boolean): string | null {
  return has ? `/api/v1/cover/${encodeURIComponent(id)}?size=128` : null;
}

async function load(query: string, signal: AbortSignal): Promise<Pick[]> {
  const words = query.trim();
  const { playlists } = await read<{ playlists: Playlist[] }>(
    '/api/v1/playlists',
    signal,
  );
  const lists = playlists
    .filter(({ name }) =>
      name.toLocaleLowerCase('de').includes(words.toLocaleLowerCase('de')),
    )
    .map((list): Pick => ({
      key: `playlist:${list.id}`,
      kind: 'playlist',
      id: list.id,
      title: list.name,
      subtitle: list.description ?? 'Playlist',
      cover: null,
    }));
  if (!words) {
    const { items } = await read<PaginatedResponse<Album>>(
      '/api/v1/albums?limit=60&sortBy=recent',
      signal,
    );
    return [
      {
        key: 'favorites',
        kind: 'favorites',
        id: '',
        title: 'Favoriten',
        subtitle: 'Alles mit Herz',
        cover: null,
      },
      ...lists,
      ...items.map((album): Pick => ({
        key: `album:${album.id}`,
        kind: 'album',
        id: album.id,
        title: album.title,
        subtitle: describeAlbum(album),
        cover: coverOf(album.id, Boolean(album.coverArtPath)),
      })),
    ];
  }
  const found = await read<SearchResponse>(
    `/api/v1/search?q=${encodeURIComponent(words)}&limit=20`,
    signal,
  );
  return [
    ...lists,
    ...found.albums.map((album): Pick => ({
      key: `album:${album.id}`,
      kind: 'album',
      id: album.id,
      title: album.title,
      subtitle: describeAlbum(album),
      cover: coverOf(album.id, Boolean(album.coverArtPath)),
    })),
    ...found.tracks.map((track): Pick => ({
      key: `track:${track.id}`,
      kind: 'track',
      id: track.id,
      title: track.title,
      subtitle: track.artistName ?? '',
      cover: coverOf(track.albumId ?? track.id, Boolean(track.coverArtPath)),
      track: toDiscTrack(track),
    })),
  ];
}

/** Was soll auf die CD? Playlists, Alben und einzelne Titel. */
export function MusicPicker({
  open,
  title,
  taken,
  onPlan,
  onTrack,
  onClose,
  onProblem,
  onAskAi,
}: {
  open: boolean;
  title: string;
  /** Titel, die schon auf der CD liegen. */
  taken: ReadonlySet<string>;
  onPlan: (plan: DiscPlan) => void;
  onTrack: (track: DiscTrack) => void;
  onClose: () => void;
  onProblem: (message: string) => void;
  /** Fehlt beim Dazulegen: Die KI stellt eine neue Playlist zusammen. */
  onAskAi?: (() => void) | undefined;
}) {
  const [query, setQuery] = useState('');
  const [picks, setPicks] = useState<Pick[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    const timer = setTimeout(
      () => {
        load(query, abort.signal).then(setPicks, () => {
          if (!abort.signal.aborted) setPicks([]);
        });
      },
      query ? 180 : 0,
    );
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [open, query]);

  const choose = async (pick: Pick) => {
    if (pick.track) {
      onTrack(pick.track);
      return;
    }
    setBusy(pick.key);
    try {
      const { plan } = await callDesktop<{ plan: DiscPlan }>('cds/plan', {
        kind: pick.kind,
        id: pick.id,
      });
      if (plan.tracks.length === 0) onProblem('Darin ist noch keine Musik.');
      else onPlan(plan);
    } catch (error) {
      onProblem(
        error instanceof Error ? error.message : 'Das hat nicht geklappt.',
      );
    } finally {
      setBusy(null);
    }
  };

  let before: Pick['kind'] | null = null;
  return (
    <Sheet open={open} onClose={onClose} title={title} size="lg">
      <label className="cd-search mb-3 flex h-12 items-center gap-3 rounded-2xl bg-[var(--st-fill)] px-4">
        <SearchIcon size={18} />
        <input
          type="search"
          value={query}
          data-autofocus=""
          placeholder="Playlist, Album oder Titel"
          aria-label="Musik suchen"
          className="min-w-0 flex-1 bg-transparent text-[16px] placeholder:text-[var(--st-text-2)]"
          onChange={(event) => {
            setQuery(event.target.value);
          }}
        />
      </label>
      {onAskAi && !query ? (
        <motion.button
          type="button"
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          whileTap={{ scale: 0.98 }}
          transition={SPRING.soft}
          className="cd-ask-row st-focus"
          onClick={onAskAi}
        >
          <span className="cd-ask-row__lamp">
            <AskTube />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold">
              Von der KI zusammenstellen
            </span>
            <span className="block text-[13.5px] text-[var(--st-text-2)]">
              Sag ihr, was auf die Scheibe soll
            </span>
          </span>
        </motion.button>
      ) : null}
      {picks?.length === 0 ? (
        <p className="py-10 text-center text-[15px] text-[var(--st-text-2)]">
          Dazu finde ich nichts.
        </p>
      ) : null}
      <ul className="min-h-[46vh]">
        {(picks ?? []).map((pick, index) => {
          const isFirst = pick.kind !== before;
          before = pick.kind;
          return (
            <motion.li
              key={pick.key}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...SPRING.soft, delay: staggerDelay(index, 0.02) }}
            >
              {isFirst && pick.kind !== 'favorites' ? (
                <h3 className="px-2 pb-1.5 pt-4 text-[14px] font-semibold text-[var(--st-text-2)]">
                  {KINDS[pick.kind]}
                </h3>
              ) : null}
              <button
                type="button"
                disabled={busy !== null}
                className="st-focus flex min-h-[60px] w-full items-center gap-3.5 rounded-xl px-2 text-left transition-colors hover:bg-[var(--st-fill)] disabled:opacity-60"
                onClick={() => {
                  void choose(pick);
                }}
              >
                <Cover
                  title={pick.title}
                  subtitle={pick.subtitle}
                  src={pick.cover}
                  size="sm"
                  className="h-11 w-11 rounded-lg"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium">
                    {pick.title}
                  </span>
                  <span className="block truncate text-[13.5px] text-[var(--st-text-2)]">
                    {busy === pick.key ? 'Kommt auf die CD …' : pick.subtitle}
                  </span>
                </span>
                {pick.track && taken.has(pick.track.id) ? (
                  <motion.span
                    initial={{ scale: 0, rotate: -40 }}
                    animate={{ scale: 1, rotate: 0 }}
                    transition={SPRING.bouncy}
                    className="text-[var(--st-accent)]"
                  >
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 20 20"
                      fill="none"
                      role="img"
                      aria-label="Liegt auf der CD"
                    >
                      <path
                        d="m4 10.6 4 4 8-9.4"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </motion.span>
                ) : null}
              </button>
            </motion.li>
          );
        })}
      </ul>
    </Sheet>
  );
}
