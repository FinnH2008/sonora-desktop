import type { AiDraft, SmartPlaylistRules, Track } from '@sonora/core';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';

/** Längere Playlists nimmt der Server nicht an. */
export const MAX_TALK_TRACKS = 200;

/** Eine Fassung der Playlist, wie eine Aufnahme im Studio. */
export interface Take {
  id: number;
  /** Womit sie entstand, in den Worten des Hörers. */
  said: string;
  /** Was die KI dazu sagt. */
  reply: string;
  tracks: readonly Track[];
  /** Diese Titel kamen in dieser Fassung dazu. */
  addedIds: readonly string[];
  draft?: AiDraft | undefined;
}

/** Ein Gespräch über eine Playlist mit allen Fassungen. */
export interface Talk {
  title: string;
  description: string;
  takes: readonly Take[];
  currentId: number;
  /** Regeln der ersten Fassung: Damit kann sie sich selbst füllen. */
  rules?: SmartPlaylistRules | undefined;
  /** Bei gesicherten Playlists der Stand, mit dem das Gespräch begann. */
  basedOn?: string | undefined;
}

export function currentTake(talk: Talk): Take | undefined {
  return talk.takes.find(({ id }) => id === talk.currentId) ?? talk.takes[0];
}

/** Hängt eine neue Fassung an und macht sie zur aktuellen. */
export function addTake(talk: Talk, take: Omit<Take, 'id'>): Talk {
  const id = Math.max(0, ...talk.takes.map((item) => item.id)) + 1;
  return { ...talk, takes: [...talk.takes, { ...take, id }], currentId: id };
}

/**
 * Das Gespräch bleibt, wenn man zwischendurch woanders hinschaut. Es liegt im
 * Zwischenspeicher der Sitzung und verschwindet mit ihr.
 */
export function useTalk(key: string) {
  const queryClient = useQueryClient();
  const queryKey = ['ai-talk', key];
  const { data } = useQuery<Talk | null>({
    queryKey,
    queryFn: skipToken,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return {
    talk: data ?? null,
    setTalk(next: Talk | null) {
      queryClient.setQueryData<Talk | null>(queryKey, next);
    },
  };
}

/** Ab so vielen Titeln lohnt es sich, einen Künstler beim Namen zu nennen. */
const FREQUENT = 3;

/**
 * Vorschläge zum Antippen: erst, was zu dieser Playlist passt, dann das
 * Übliche. Was schon gesagt ist, kommt nicht noch einmal.
 */
export function suggestChanges(
  tracks: readonly Track[],
  said: readonly string[],
  count = 3,
): string[] {
  const plays = new Map<string, number>();
  for (const { artistName } of tracks) {
    if (artistName) plays.set(artistName, (plays.get(artistName) ?? 0) + 1);
  }
  const [top] = [...plays].sort((a, b) => b[1] - a[1]);
  const spoken = said.map((text) => text.toLowerCase());
  // „Ruhiger zum Ende“ steckt auch in „am Ende ruhiger“.
  const isSaid = (idea: string) =>
    spoken.some((text) =>
      idea
        .toLowerCase()
        .split(' ')
        .every((word) => word.length < 4 || text.includes(word)),
    );
  const ideas = [
    'Ruhiger zum Ende',
    top && top[1] >= FREQUENT && plays.size > 1 ? `Weniger ${top[0]}` : null,
    'Mehr Energie',
    tracks.length > 40 ? 'Kürzer' : tracks.length < 20 ? 'Länger' : null,
    'Fröhlicher',
    'Neu mischen',
    'Höhepunkt in die Mitte',
    'Ganz anders',
  ];
  return ideas
    .filter((idea) => idea !== null && !isSaid(idea))
    .slice(0, count) as string[];
}

/** Höhen für die kleine Silhouette: Mittelwerte in gleich breiten Stücken. */
export function silhouette(
  heights: readonly (number | null)[],
  count: number,
): number[] {
  const parts = Math.min(count, heights.length);
  return Array.from({ length: parts }, (_, index) => {
    const part = heights
      .slice(
        Math.floor((index * heights.length) / parts),
        Math.floor(((index + 1) * heights.length) / parts),
      )
      .filter((height) => height !== null);
    return part.length === 0
      ? 0.3
      : part.reduce((sum, height) => sum + height, 0) / part.length;
  });
}
