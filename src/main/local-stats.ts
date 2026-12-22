import type {
  ListeningStatsResponse,
  StatsRange,
  TopArtistStat,
  TopGenreStat,
  TopTrackStat,
} from '@sonora/core';
import type { Library, Play } from './library.js';

const DAYS: Readonly<Record<string, number>> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
  '365d': 365,
};

/** Rechnet Zeitpunkte in den Tag um, den die Uhr an der Wand zeigt. */
function localKey(iso: string): string {
  const date = new Date(iso);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${String(date.getFullYear())}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}`;
}

interface Summary {
  totalPlays: number;
  completedPlays: number;
  totalListenMs: number;
  uniqueTracks: number;
  uniqueArtists: number;
  uniqueAlbums: number;
  activeDays: number;
  topTracks: TopTrackStat[];
  topArtists: TopArtistStat[];
  topGenres: TopGenreStat[];
  months: { month: string; playCount: number; totalListenMs: number }[];
  hours: { hour: number; playCount: number }[];
}

function summarize(library: Library, plays: readonly Play[]): Summary {
  const days = new Set<string>();
  const albums = new Set<string>();
  const months = new Map<string, Summary['months'][number]>();
  const hours = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    playCount: 0,
  }));
  const tracks = new Map<string, TopTrackStat>();
  const artists = new Map<
    string,
    { stat: TopArtistStat; heard: Set<string> }
  >();
  const genres = new Map<string, TopGenreStat>();
  let totalPlays = 0;
  let completedPlays = 0;
  let totalListenMs = 0;

  for (const play of plays) {
    const stored = library.tracks.get(play.trackId);
    if (!stored) continue;
    const { track } = stored;
    // Ganz gehörte Titel melden manchmal die Stelle null.
    const heardMs =
      play.completed && play.positionMs === 0
        ? track.durationMs
        : Math.min(play.positionMs, track.durationMs);
    totalPlays += 1;
    if (play.completed) completedPlays += 1;
    totalListenMs += heardMs;
    const key = localKey(play.playedAt);
    days.add(key.slice(0, 10));
    if (track.albumId) albums.add(track.albumId);
    const month = months.get(key.slice(0, 7)) ?? {
      month: key.slice(0, 7),
      playCount: 0,
      totalListenMs: 0,
    };
    month.playCount += 1;
    month.totalListenMs += heardMs;
    months.set(month.month, month);
    const hour = hours[Number(key.slice(11))];
    if (hour) hour.playCount += 1;

    // Die Liste kommt mit dem Neuesten zuerst.
    const top = tracks.get(track.id) ?? {
      track,
      artistName: track.artistName ?? '',
      albumTitle: track.albumTitle ?? '',
      playCount: 0,
      totalListenMs: 0,
      lastPlayedAt: play.playedAt,
    };
    top.playCount += 1;
    top.totalListenMs += heardMs;
    tracks.set(track.id, top);

    const artist = library.artists.get(track.primaryArtistId ?? '');
    if (artist) {
      const { stat, heard } = artists.get(artist.id) ?? {
        stat: { artist, playCount: 0, totalListenMs: 0, uniqueTracksPlayed: 0 },
        heard: new Set<string>(),
      };
      heard.add(track.id);
      stat.playCount += 1;
      stat.totalListenMs += heardMs;
      stat.uniqueTracksPlayed = heard.size;
      artists.set(artist.id, { stat, heard });
    }
    for (const { name } of stored.genres) {
      const genre = genres.get(name) ?? {
        genreName: name,
        playCount: 0,
        totalListenMs: 0,
      };
      genre.playCount += 1;
      genre.totalListenMs += heardMs;
      genres.set(name, genre);
    }
  }
  const mostPlayed = (
    a: { playCount: number; totalListenMs: number },
    b: { playCount: number; totalListenMs: number },
  ) => b.playCount - a.playCount || b.totalListenMs - a.totalListenMs;
  return {
    totalPlays,
    completedPlays,
    totalListenMs,
    uniqueTracks: tracks.size,
    uniqueArtists: artists.size,
    uniqueAlbums: albums.size,
    activeDays: days.size,
    topTracks: [...tracks.values()].sort(mostPlayed),
    topArtists: [...artists.values()].map(({ stat }) => stat).sort(mostPlayed),
    topGenres: [...genres.values()].sort(mostPlayed),
    months: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
    hours,
  };
}

/** Rückblick und Zahlen aus dem eigenen Hörverlauf. */
export function summarizePlays(
  library: Library,
  query: URLSearchParams,
): ListeningStatsResponse {
  const plays = library.listPlays();
  const days = DAYS[query.get('range') ?? ''];
  const since = days ? Date.now() - days * 86_400_000 : 0;
  const overall = summarize(
    library,
    plays.filter((play) => Date.parse(play.playedAt) >= since),
  );
  const yearOf = (play: Play) => new Date(play.playedAt).getFullYear();
  const thisYear = new Date().getFullYear();
  const played = [...new Set(plays.map(yearOf))].sort((a, b) => b - a);
  const availableYears = played.length > 0 ? played : [thisYear];
  const year = Number(query.get('year')) || (availableYears[0] ?? thisYear);
  const review = summarize(
    library,
    plays.filter((play) => yearOf(play) === year),
  );
  const [peak] = [...review.months].sort((a, b) => b.playCount - a.playCount);
  return {
    range: (days ? query.get('range') : 'all') as StatsRange,
    overview: {
      totalPlays: overall.totalPlays,
      completedPlays: overall.completedPlays,
      totalListenMs: overall.totalListenMs,
      uniqueTracks: overall.uniqueTracks,
      uniqueArtists: overall.uniqueArtists,
      uniqueAlbums: overall.uniqueAlbums,
      activeDays: overall.activeDays,
    },
    topTracks: overall.topTracks.slice(0, 15),
    topArtists: overall.topArtists.slice(0, 15),
    topGenres: overall.topGenres.slice(0, 12),
    activityByMonth: overall.months.slice(-24),
    hourOfDayDistribution: overall.hours,
    yearInReview: {
      year,
      availableYears,
      totalPlays: review.totalPlays,
      totalListenMs: review.totalListenMs,
      activeDays: review.activeDays,
      uniqueTracks: review.uniqueTracks,
      uniqueArtists: review.uniqueArtists,
      topArtist: review.topArtists[0] ?? null,
      topTrack: review.topTracks[0] ?? null,
      topGenre: review.topGenres[0]?.genreName ?? null,
      peakMonth: peak?.month ?? null,
    },
  };
}
