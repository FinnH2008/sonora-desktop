import {
  type AiDraft,
  type AiFlow,
  type AiRankedLibraryQuery,
  fitSound,
  MAX_AI_PLAYLIST_TRACKS,
  normalizeCatalogKey,
  shuffleBySeed,
  type SoundTargets,
  type Track,
  uniqueSongs,
} from '@sonora/core';
import type { TrackTraits } from '@sonora/db';
import type { AiChange, AiChangeName } from './ai-change.js';
import { chooseVaried, mixUp, relaxedRankedQueries } from './ai-playlists.js';

type SoundKey = keyof SoundTargets;

/** So weit rückt ein „ruhiger“ oder „fröhlicher“ das Ziel. */
const SHIFT = 0.25;
const SHIFTS: Partial<
  Record<AiChangeName, { key: SoundKey; direction: 1 | -1 }>
> = {
  calmer: { key: 'energy', direction: -1 },
  stronger: { key: 'energy', direction: 1 },
  happier: { key: 'valence', direction: 1 },
  sadder: { key: 'valence', direction: -1 },
  danceable: { key: 'danceability', direction: 1 },
  acoustic: { key: 'acousticness', direction: 1 },
  electronic: { key: 'acousticness', direction: -1 },
};
const TARGETS = {
  energy: 'targetEnergy',
  danceability: 'targetDanceability',
  valence: 'targetValence',
  acousticness: 'targetAcousticness',
} as const satisfies Record<SoundKey, keyof AiRankedLibraryQuery>;

const FLOWS: Partial<Record<AiChangeName, AiFlow>> = {
  calm_end: 'calm_end',
  strong_end: 'strong_end',
  peak_middle: 'peak_middle',
};
/** Welcher Teil einer Playlist leiser oder lauter sein muss, damit man es hört. */
const STAGES: Readonly<
  Record<AiFlow, readonly { share: number; direction: 1 | -1 }[]>
> = {
  mixed: [],
  calm_end: [{ share: 0.3, direction: -1 }],
  strong_end: [
    { share: 0.3, direction: -1 },
    { share: 0.25, direction: 1 },
  ],
  peak_middle: [{ share: 0.3, direction: 1 }],
};
/** So weit neben dem Durchschnitt hört man den Unterschied. */
const AUDIBLE = 0.1;
/** Höchstens so viel wechselt, wenn sich nur der Klang ändern soll. */
const MAX_SWAPPED = 0.6;
const MIN_SWAPPED = 0.2;
/** So viel besser muss ein Titel passen, damit ein anderer für ihn geht. */
const MIN_GAIN = 0.04;

export interface RefineContext {
  tracks: readonly Track[];
  draft: AiDraft;
  change: AiChange;
  /** Welche Namen im Satz Künstler sind; alle anderen sind Genres. */
  artistNames: readonly string[];
  /** Einzelne Titel, die gehen sollen. */
  drop: ReadonlySet<string>;
  /** Mit diesem Titel soll es losgehen. */
  startId: string | null;
  seed: string;
  readTraits: (trackIds: readonly string[]) => Map<string, TrackTraits>;
  /** Die besten Treffer aus der Mediathek, der beste zuerst. */
  search: (query: AiRankedLibraryQuery) => Track[];
  /** Lässt die KI streichen, was nicht zum Wunsch passt. */
  review?: ((tracks: Track[], count: number) => Promise<Track[]>) | undefined;
}

export interface RefineResult {
  tracks: Track[];
  addedIds: string[];
  removedIds: string[];
  draft: AiDraft;
  reply: string;
}

const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

const plural = (count: number, one: string, many: string) =>
  `${String(count)} ${count === 1 ? one : many}`;

function average(values: readonly (number | null | undefined)[]) {
  const known = values.filter((value) => typeof value === 'number');
  return known.length === 0
    ? null
    : known.reduce((sum, value) => sum + value, 0) / known.length;
}

/** Ohne Wunsch zählt, wonach die Playlist klingt: ihre häufigsten Genres. */
function guessGenres(traits: Iterable<TrackTraits>): string[] {
  const counts = new Map<string, number>();
  let all = 0;
  for (const { genres } of traits) {
    all += 1;
    for (const genre of genres) counts.set(genre, (counts.get(genre) ?? 0) + 1);
  }
  return [...counts]
    .filter(([, count]) => count >= all / 5)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([genre]) => genre);
}

/** Rückt gleiche Künstler auseinander, ohne die Reihenfolge groß zu stören. */
function loosen(tracks: readonly Track[]): Track[] {
  const list = [...tracks];
  for (let index = 1; index < list.length - 1; index += 1) {
    const before = list[index - 1]?.primaryArtistId;
    if (!before || list[index]?.primaryArtistId !== before) continue;
    const other = list.findIndex(
      (track, place) =>
        place > index && place <= index + 3 && track.primaryArtistId !== before,
    );
    if (other > 0) list.splice(index, 0, ...list.splice(other, 1));
  }
  return list;
}

/**
 * Baut eine Playlist nach einem Zuruf um. Was gefällt, bleibt an seinem Platz:
 * Es geht nur, was dem neuen Wunsch widerspricht, und Neues rückt in die Lücken.
 */
export async function refinePlaylist(
  context: RefineContext,
): Promise<RefineResult> {
  const { change, draft, seed } = context;
  const current = [...context.tracks];
  const wants = (name: AiChangeName) => change.changes.includes(name);
  const startsOver = wants('start_over');

  const traits = context.readTraits(current.map(({ id }) => id));
  const learn = (tracks: readonly Track[]) => {
    const unknown = tracks.map(({ id }) => id).filter((id) => !traits.has(id));
    for (const [id, found] of context.readTraits(unknown)) {
      traits.set(id, found);
    }
  };
  const soundOf = (track: Track) => traits.get(track.id)?.sound;
  const mean = (tracks: readonly Track[], key: SoundKey) =>
    average(tracks.map((track) => soundOf(track)?.[key]));

  const isNamed = (track: Track, names: readonly string[]) => {
    const known = traits.get(track.id);
    if (!known) return false;
    return names.some(
      (name) =>
        known.genres.some((genre) => genre.includes(name.toLowerCase())) ||
        known.artistKeys.includes(normalizeCatalogKey(name)),
    );
  };

  // 1. Der neue Wunsch.
  const { more, less, without } = change;
  const isArtist = (name: string) => context.artistNames.includes(name);
  const moreArtists = more.filter(isArtist);
  const moreGenres = more.filter((name) => !isArtist(name));
  const query = mergeQuery(draft.query, {
    moreArtists,
    moreGenres,
    withoutArtists: without.filter(isArtist),
    withoutGenres: without.filter((name) => !isArtist(name)),
    change,
  });
  const hasTopic =
    query.genres.length + query.artistNames.length + query.searchTerms.length >
    0;
  const topic = hasTopic ? query.genres : guessGenres(traits.values());
  const shifts = change.changes.flatMap((name) => SHIFTS[name] ?? []);
  for (const { key, direction } of shifts) {
    const wanted = clamp(
      (mean(current, key) ?? 0.5) + direction * SHIFT,
      0.12,
      0.88,
    );
    const before = query[TARGETS[key]] ?? wanted;
    query[TARGETS[key]] =
      direction < 0 ? Math.min(before, wanted) : Math.max(before, wanted);
  }
  const targets: SoundTargets = {
    energy: query.targetEnergy,
    danceability: query.targetDanceability,
    valence: query.targetValence,
    acousticness: query.targetAcousticness,
  };
  const fitOf = (track: Track) =>
    fitSound(targets, soundOf(track) ?? {})?.fit ?? 0.5;
  const worstFirst = (tracks: readonly Track[]) =>
    [...tracks].sort((a, b) => fitOf(a) - fitOf(b));

  // 2. Was gehen muss.
  const leaving = new Set(context.drop);
  const isBarred = (track: Track) => {
    if (isNamed(track, without)) return true;
    if (change.yearFrom === null && change.yearTo === null) return false;
    const year = traits.get(track.id)?.year ?? null;
    return (
      year === null ||
      year < (change.yearFrom ?? year) ||
      year > (change.yearTo ?? year)
    );
  };
  for (const track of current) {
    if (startsOver || isBarred(track)) leaving.add(track.id);
  }
  const staying = () => current.filter(({ id }) => !leaving.has(id));
  const tooMany = shuffleBySeed(
    staying().filter((track) => isNamed(track, less)),
    seed,
  );
  for (const track of tooMany.slice(0, Math.ceil(tooMany.length * 0.6))) {
    leaving.add(track.id);
  }
  // Was der Hörer nicht mehr will, kommt auch später nicht zurück.
  const rejected = new Set(leaving);
  // Diese dürfen gehen, aber nur, wenn etwas Besseres kommt.
  let swappable: Track[] = [];
  if (shifts.length > 0 && !startsOver) {
    const ranked = worstFirst(staying());
    const unfit = ranked.filter((track) => fitOf(track) < 0.8).length;
    const count = clamp(
      unfit,
      Math.ceil(ranked.length * MIN_SWAPPED),
      Math.ceil(ranked.length * MAX_SWAPPED),
    );
    swappable = ranked.slice(0, count);
  }

  // 3. Wie lang sie wird.
  const size = resolveSize(current, change);

  // 4. Was dazukommt.
  const dropped = new Set([...draft.droppedIds, ...rejected]);
  const incoming: Track[] = [];
  const find = (
    wanted: AiRankedLibraryQuery,
    keep: (track: Track) => boolean = () => true,
  ) => {
    const found = context.search(wanted);
    learn(found);
    const songs = new Set<string>();
    const readSong = (track: Track) => ({
      title: track.title,
      artistId: track.primaryArtistId,
    });
    uniqueSongs([...staying(), ...incoming], readSong, songs);
    const used = new Set([...current, ...incoming].map(({ id }) => id));
    return uniqueSongs(
      found.filter(
        (track) =>
          !used.has(track.id) &&
          !isNamed(track, without) &&
          !isNamed(track, less) &&
          // Was einmal ging, kommt nur zurück, wenn es jemand beim Namen ruft.
          (!dropped.has(track.id) || isNamed(track, more)) &&
          keep(track),
      ),
      readSong,
      songs,
    );
  };
  const wish = { text: draft.wish, artistNames: query.artistNames };

  if (more.length > 0) {
    const isWanted = (track: Track) => isNamed(track, more);
    const have = staying().filter(isWanted).length;
    const goal = change.isOnly
      ? size
      : Math.min(
          size,
          Math.max(have + Math.ceil(size * 0.25), Math.ceil(size * 0.4)),
        );
    const found = find(
      {
        ...query,
        genres: moreGenres,
        artistNames: moreArtists,
        searchTerms: [],
      },
      isWanted,
    );
    incoming.push(
      ...chooseVaried(found, goal - have, { text: '', artistNames: [] }),
    );
  }

  const flow = wants('shuffle')
    ? 'mixed'
    : (change.changes.flatMap((name) => FLOWS[name] ?? [])[0] ?? draft.flow);
  const isNewFlow = flow !== 'mixed' && flow !== draft.flow;
  const level = mean(current, 'energy');
  const isMeasured =
    level !== null &&
    current.filter((track) => typeof soundOf(track)?.energy === 'number')
      .length *
      2 >=
      current.length;
  const isBeyond = (track: Track, direction: 1 | -1) => {
    const energy = soundOf(track)?.energy;
    return (
      typeof energy === 'number' &&
      (energy - (level ?? 0.5)) * direction >= AUDIBLE
    );
  };
  if (isNewFlow && isMeasured) {
    for (const { share, direction } of STAGES[flow]) {
      const have = [...staying(), ...incoming].filter((track) =>
        isBeyond(track, direction),
      ).length;
      const missing = Math.ceil(size * share) - have;
      if (missing <= 0) continue;
      const found = find(
        {
          ...query,
          genres: topic,
          targetEnergy: clamp(level + direction * 0.35, 0.1, 0.9),
        },
        (track) => isBeyond(track, direction),
      );
      incoming.push(...chooseVaried(found, missing, wish));
    }
  }

  // Für jeden Neuen geht einer, der am wenigsten zum Wunsch beiträgt.
  const surplus = staying().length + incoming.length - size;
  if (surplus > 0) {
    const isNeeded = (track: Track) =>
      isNamed(track, more) ||
      track.id === context.startId ||
      (isMeasured &&
        STAGES[flow].some(({ direction }) => isBeyond(track, direction)));
    const candidates = shuffleBySeed(staying(), seed);
    const order = [
      ...worstFirst(candidates.filter((track) => !isNeeded(track))),
      ...worstFirst(candidates.filter(isNeeded)),
    ];
    for (const track of order.slice(0, surplus)) leaving.add(track.id);
  }

  const wanted = { ...query, genres: topic };
  const hopes = [wanted, ...relaxedRankedQueries(wanted)].filter(
    // Der Zeitraum ist ausgesprochen, der bleibt.
    ({ yearFrom, yearTo }) =>
      yearFrom === query.yearFrom && yearTo === query.yearTo,
  );
  for (const hope of hopes) {
    const open = Math.max(0, size - staying().length - incoming.length);
    const replaceable = swappable.filter(({ id }) => !leaving.has(id));
    const count = open + replaceable.length;
    if (count === 0) break;
    const shortlist = chooseVaried(
      find(hope, (track) => !isBarred(track)),
      count * 2,
      wish,
    );
    const checked =
      context.review && shortlist.length > 0
        ? await context.review(shortlist, count)
        : shortlist;
    const chosen = chooseVaried(checked, count, wish);
    incoming.push(...chosen.slice(0, open));
    const best = worstFirst(chosen.slice(open)).reverse();
    for (const [index, old] of replaceable.entries()) {
      const next = best[index];
      if (!next || fitOf(next) < fitOf(old) + MIN_GAIN) break;
      leaving.add(old.id);
      incoming.push(next);
    }
  }

  // 5. Die Reihenfolge.
  let tracks = placeInGaps(current, leaving, incoming);
  if (wants('shuffle')) tracks = mixUp(shuffleBySeed(tracks, seed));
  else if (startsOver) tracks = mixUp(tracks);
  if (flow !== 'mixed' && isMeasured) {
    tracks = shapeFlow(
      tracks,
      flow,
      (track) => soundOf(track)?.energy ?? level,
    );
  }
  const start = tracks.find(({ id }) => id === context.startId);
  if (start) tracks = [start, ...tracks.filter((track) => track !== start)];

  const isKept = new Set(tracks.map(({ id }) => id));
  const wasThere = new Set(current.map(({ id }) => id));
  const removed = current.filter(({ id }) => !isKept.has(id));
  const added = tracks.filter(({ id }) => !wasThere.has(id));
  return {
    tracks,
    addedIds: added.map(({ id }) => id),
    removedIds: removed.map(({ id }) => id),
    draft: {
      wish: draft.wish,
      query: { ...query, limit: clamp(tracks.length, 1, 200) },
      flow: isMeasured ? flow : draft.flow,
      droppedIds: [...new Set([...rejected, ...draft.droppedIds])]
        .filter((id) => !isKept.has(id))
        .slice(0, 400),
    },
    reply: describeResult({
      context,
      before: current,
      after: tracks,
      size,
      added,
      removed,
      isMeasured,
      hasMore: added.some((track) => isNamed(track, more)),
      mean,
    }),
  };
}

function mergeQuery(
  query: AiRankedLibraryQuery,
  next: {
    moreArtists: string[];
    moreGenres: string[];
    withoutArtists: string[];
    withoutGenres: string[];
    change: AiChange;
  },
): AiRankedLibraryQuery {
  const merge = (
    old: readonly string[],
    plus: readonly string[],
    minus: readonly string[],
    max: number,
  ) => {
    const gone = new Set(minus.map((name) => name.toLowerCase()));
    const known = new Set<string>();
    return [...plus, ...old]
      .filter((name) => {
        const key = name.toLowerCase();
        if (gone.has(key) || known.has(key)) return false;
        known.add(key);
        return true;
      })
      .slice(0, max);
  };
  const { moreArtists, moreGenres, withoutArtists, withoutGenres } = next;
  const { yearFrom, yearTo } = next.change;
  const hasYears = yearFrom !== null || yearTo !== null;
  return {
    ...query,
    genres: merge(query.genres, moreGenres, withoutGenres, 10),
    withoutGenres: merge(query.withoutGenres, withoutGenres, moreGenres, 10),
    artistNames: merge(query.artistNames, moreArtists, withoutArtists, 10),
    withoutArtistNames: merge(
      query.withoutArtistNames,
      withoutArtists,
      moreArtists,
      20,
    ),
    yearFrom: hasYears ? yearFrom : query.yearFrom,
    yearTo: hasYears ? yearTo : query.yearTo,
    sortBy: 'mixed',
  };
}

const TYPICAL_LENGTH_MS = 210_000;

function resolveSize(current: readonly Track[], change: AiChange): number {
  const { songs, minutes, changes } = change;
  let size = current.length;
  if (minutes !== null) {
    const length =
      average(
        current.map(({ durationMs }) =>
          durationMs > 1000 ? durationMs : null,
        ),
      ) ?? TYPICAL_LENGTH_MS;
    size = Math.round((minutes * 60_000) / length);
  } else if (songs !== null) {
    size = songs;
  } else if (changes.includes('shorter')) {
    size = Math.round(size * 0.7);
  } else if (changes.includes('longer')) {
    size = Math.ceil(size * 1.4);
  }
  return clamp(size, 1, Math.max(MAX_AI_PLAYLIST_TRACKS, current.length));
}

/** Neue Titel rücken auf die frei gewordenen Plätze, der Rest verteilt sich. */
function placeInGaps(
  current: readonly Track[],
  leaving: ReadonlySet<string>,
  incoming: readonly Track[],
): Track[] {
  const waiting = [...incoming];
  const result: Track[] = [];
  const takeFor = (before: Track | undefined, after: Track | undefined) => {
    const place = waiting.findIndex(
      ({ primaryArtistId }) =>
        primaryArtistId === null ||
        (primaryArtistId !== before?.primaryArtistId &&
          primaryArtistId !== after?.primaryArtistId),
    );
    return waiting.splice(Math.max(0, place), 1);
  };
  current.forEach((track, index) => {
    if (!leaving.has(track.id)) {
      result.push(track);
      return;
    }
    const after = current
      .slice(index + 1)
      .find((next) => !leaving.has(next.id));
    result.push(...takeFor(result.at(-1), after));
  });
  const rest = waiting.length;
  for (let step = 1; step <= rest; step += 1) {
    const place = Math.round((step * result.length) / rest);
    result.splice(place, 0, ...takeFor(result[place - 1], result[place]));
  }
  return result;
}

/** Ordnet nach Kraft, lässt aber stehen, was schon passt. */
function shapeFlow(
  tracks: readonly Track[],
  flow: Exclude<AiFlow, 'mixed'>,
  energyOf: (track: Track) => number,
): Track[] {
  const rising = [...tracks].sort((a, b) => energyOf(a) - energyOf(b));
  if (flow === 'strong_end') return loosen(rising);
  if (flow === 'peak_middle') {
    // Reihum nach links und rechts: Die kräftigsten treffen sich in der Mitte.
    const left = rising.filter((_, index) => index % 2 === 0);
    const right = rising.filter((_, index) => index % 2 === 1).reverse();
    return [...loosen(left), ...loosen(right)];
  }
  const tail = new Set(rising.slice(0, Math.ceil(tracks.length * 0.4)));
  return [
    ...loosen(tracks.filter((track) => !tail.has(track))),
    ...loosen(rising.filter((track) => tail.has(track)).reverse()),
  ];
}

const SOUND_REPLIES: Readonly<
  Partial<Record<AiChangeName, { done: string; stuck: string }>>
> = {
  calmer: {
    done: 'Jetzt ist sie ruhiger.',
    stuck: 'Ruhiger geht es mit deiner Mediathek kaum.',
  },
  stronger: {
    done: 'Jetzt ist mehr Kraft drin.',
    stuck: 'Mehr Kraft gibt deine Mediathek dafür kaum her.',
  },
  happier: {
    done: 'Die Stimmung ist jetzt heller.',
    stuck: 'Fröhlicher geht es mit deiner Mediathek kaum.',
  },
  sadder: {
    done: 'Jetzt klingt sie wehmütiger.',
    stuck: 'Trauriger geht es mit deiner Mediathek kaum.',
  },
  danceable: {
    done: 'Jetzt geht sie mehr in die Beine.',
    stuck: 'Tanzbarer geht es mit deiner Mediathek kaum.',
  },
  acoustic: {
    done: 'Jetzt klingt sie handgemachter.',
    stuck: 'Handgemachter geht es mit deiner Mediathek kaum.',
  },
  electronic: {
    done: 'Jetzt klingt sie elektronischer.',
    stuck: 'Elektronischer geht es mit deiner Mediathek kaum.',
  },
};

const FLOW_REPLIES: Partial<Record<AiChangeName, string>> = {
  calm_end: 'Zum Ende hin wird es jetzt ruhiger.',
  strong_end: 'Sie beginnt ruhig und steigert sich bis zum Schluss.',
  peak_middle: 'Der Höhepunkt liegt jetzt in der Mitte.',
};

function joinNames(names: readonly string[]): string {
  return names.length < 2
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} und ${names.at(-1) ?? ''}`;
}

/** Sagt, was wirklich passiert ist, nicht, was gewünscht war. */
function describeResult({
  context,
  before,
  after,
  size,
  added,
  removed,
  isMeasured,
  hasMore,
  mean,
}: {
  context: RefineContext;
  before: readonly Track[];
  after: readonly Track[];
  /** So lang sollte sie werden. */
  size: number;
  added: readonly Track[];
  removed: readonly Track[];
  isMeasured: boolean;
  hasMore: boolean;
  mean: (tracks: readonly Track[], key: SoundKey) => number | null;
}): string {
  const { change, drop, startId } = context;
  const isMoved = before.some(({ id }, index) => after[index]?.id !== id);
  const replies: string[] = [];
  if (change.changes.includes('start_over') && added.length > 0) {
    replies.push('Dann noch einmal ganz anders.');
  }
  const gone = before.filter(
    ({ id }) => drop.has(id) && removed.some((track) => track.id === id),
  );
  if (gone.length > 0) {
    replies.push(
      `${joinNames(gone.map(({ title }) => `„${title}“`))} ${gone.length === 1 ? 'ist' : 'sind'} raus.`,
    );
  }
  if (change.without.length > 0) {
    replies.push(
      `${joinNames(change.without)} ${change.without.length === 1 ? 'ist' : 'sind'} raus.`,
    );
  }
  if (change.less.length > 0) {
    replies.push(`Weniger ${joinNames(change.less)}.`);
  }
  if (change.more.length > 0) {
    const names = joinNames(change.more);
    replies.push(
      hasMore ? `Mehr ${names} ist drin.` : `Mehr ${names} habe ich nicht.`,
    );
  }
  for (const name of change.changes) {
    const shift = SHIFTS[name];
    const reply = SOUND_REPLIES[name];
    if (!shift || !reply) continue;
    const was = mean(before, shift.key);
    const is = mean(after, shift.key);
    const isHeard =
      was !== null && is !== null && (is - was) * shift.direction > 0.015;
    replies.push(isHeard ? reply.done : reply.stuck);
  }
  for (const name of change.changes) {
    const reply = FLOW_REPLIES[name];
    if (reply) {
      replies.push(
        isMeasured
          ? reply
          : 'Für den Verlauf muss Sonora deine Titel erst anhören. Das läuft im Hintergrund.',
      );
    }
  }
  if (change.changes.includes('shuffle') && isMoved)
    replies.push('Neu gemischt.');
  const { yearFrom, yearTo } = change;
  if (yearFrom !== null || yearTo !== null) {
    replies.push(
      yearFrom === null
        ? `Jetzt nur Musik bis ${String(yearTo)}.`
        : yearTo === null
          ? `Jetzt nur Musik ab ${String(yearFrom)}.`
          : `Jetzt nur Musik von ${String(yearFrom)} bis ${String(yearTo)}.`,
    );
  }
  if (startId !== null && after[0]?.id === startId) {
    replies.push(`Los geht es mit „${after[0].title}“.`);
  }
  if (after.length < Math.min(size, before.length)) {
    replies.push(
      `Mehr Passendes gibt deine Mediathek nicht her, deshalb jetzt ${plural(after.length, 'Titel', 'Titel')}.`,
    );
  } else if (after.length !== before.length) {
    replies.push(
      `${after.length < before.length ? 'Kürzer' : 'Länger'}: jetzt ${plural(after.length, 'Titel', 'Titel')}.`,
    );
  }
  if (added.length > 0 && !change.changes.includes('start_over')) {
    replies.push(
      `${plural(added.length, 'Titel ist', 'Titel sind')} neu, ${plural(after.length - added.length, 'bleibt', 'bleiben')}.`,
    );
  }
  if (added.length === 0 && removed.length === 0 && !isMoved) {
    return change.changes.some((name) => FLOW_REPLIES[name]) && !isMeasured
      ? replies.join(' ')
      : 'Dazu finde ich in deiner Mediathek nichts, was besser passt. Deshalb bleibt sie, wie sie ist.';
  }
  return replies.join(' ');
}
