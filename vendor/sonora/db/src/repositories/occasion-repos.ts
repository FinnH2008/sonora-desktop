import {
  countOccasion,
  getOccasion,
  hashFraction,
  mixOccasion,
  type Occasion,
  OCCASION_TRACKS,
  type OccasionCandidate,
  type OccasionDetailResponse,
  type OccasionFiller,
  type OccasionId,
  OCCASIONS,
  type OccasionSummary,
  soundLimits,
  type SoundRange,
  SPOKEN_GENRES,
  type Track,
} from '@sonora/core';
import type { SqliteDatabase } from '../index.js';
import { buildAllowedLibrariesFragment } from './shared.js';

const MAX_MATCHES = 2000;
/** Aus so vielen passenden Titeln wird aufgefüllt; genug für mehrere Abende. */
const MAX_FILLERS = 5 * OCCASION_TRACKS;
/** Zum Zählen reichen doppelt so viele: Doppelte Lieder fallen noch weg. */
const COUNTED_FILLERS = 2 * OCCASION_TRACKS;
/**
 * Kurze Zwischenspiele und ganze DJ-Sets halten einen Abend nur auf. Bis zu
 * einer Sekunde heißt: Die Länge ist noch nicht eingelesen.
 */
const FILLER_MS = { min: 75_000, max: 12 * 60_000 };
const SPOKEN = toFtsGroup('genre_names', SPOKEN_GENRES);

export interface OccasionScope {
  libraryId?: string | undefined;
  allowedLibraryIds?: readonly string[] | null | undefined;
}

export interface OccasionMixScope extends OccasionScope {
  /** Tag als `2026-12-24`; jeden Tag kommt eine neue Mischung. */
  day: string;
  mix?: number | undefined;
  /** Nur Titel, die vom Fest handeln, ohne Auffüllen. */
  onlyMatches?: boolean | undefined;
}

function toFtsGroup(columns: string, phrases: readonly string[]): string {
  return `{${columns}} : (${phrases.map((phrase) => `"${phrase}"*`).join(' OR ')})`;
}

function toFtsQuery(occasion: Occasion): string {
  const groups = [
    toFtsGroup(
      occasion.matchesAlbum
        ? 'title genre_names album_title'
        : 'title genre_names',
      occasion.words,
    ),
  ];
  if (occasion.genres.length > 0) {
    groups.push(toFtsGroup('genre_names', occasion.genres));
  }
  if (occasion.artists.length > 0) {
    groups.push(toFtsGroup('artist_names', occasion.artists));
  }
  return groups.join(' OR ');
}

function toSoundSql(sound: SoundRange): { sql: string; params: number[] } {
  const limits = soundLimits(sound);
  return {
    sql: limits.map(({ key }) => `taf.${key} BETWEEN ? AND ?`).join(' AND '),
    params: limits.flatMap(({ min, max }) => [min, max]),
  };
}

export function createOccasionRepository(
  db: SqliteDatabase,
  catalog: {
    getActiveEnabledTracksByIds(ids: readonly string[]): Map<string, Track>;
  },
) {
  function scopeSql(scope: OccasionScope): { sql: string; params: string[] } {
    const allowed = buildAllowedLibrariesFragment(
      't.library_id',
      scope.allowedLibraryIds,
    );
    return {
      sql: `t.deleted_at IS NULL AND l.is_enabled = 1${
        scope.libraryId ? ' AND t.library_id = ?' : ''
      }${allowed.sql}`,
      params: [
        ...(scope.libraryId ? [scope.libraryId] : []),
        ...allowed.params,
      ],
    };
  }

  function findMatches(
    occasion: Occasion,
    scope: OccasionScope,
  ): OccasionCandidate[] {
    const { sql, params } = scopeSql(scope);
    return db
      .prepare<string[], OccasionCandidate>(
        `SELECT t.id, t.title, t.primary_artist_id AS artistId
         FROM tracks_fts fts
         JOIN tracks t ON t.id = fts.track_id
         JOIN libraries l ON l.id = t.library_id
         WHERE tracks_fts MATCH ? AND ${sql}
         LIMIT ${String(MAX_MATCHES)}`,
      )
      .all(`(${toFtsQuery(occasion)}) NOT ${SPOKEN}`, ...params);
  }

  /**
   * Musik, die so klingt, wie es zum Fest passt (siehe `rankOccasionFiller`).
   * Weihnachtslieder füllen nie ein anderes Fest auf.
   */
  function findFillers(
    occasion: Occasion,
    scope: OccasionScope,
    /** Ohne Tag geht es nur ums Zählen; dann muss nichts sortiert werden. */
    day: string | null,
  ): OccasionCandidate[] {
    const { sql, params } = scopeSql(scope);
    const { genres, sound, looseSound } = occasion.filler;
    const exact = toSoundSql(sound);
    const loose = toSoundSql(looseSound);
    const christmas = getOccasion('weihnachten');
    const unwanted = christmas
      ? `${toFtsQuery(christmas)} OR ${SPOKEN}`
      : SPOKEN;
    return db
      .prepare<(string | number)[], OccasionCandidate>(
        `WITH genre_hits AS MATERIALIZED (
           SELECT track_id FROM tracks_fts WHERE tracks_fts MATCH ?
         )
         SELECT id, title, artistId, fit FROM (
           SELECT t.id, t.title, t.primary_artist_id AS artistId, t.rowid AS place,
             CASE
               WHEN taf.track_id IS NULL THEN 2 * (g.track_id IS NOT NULL)
               WHEN ${exact.sql} THEN 2 + (g.track_id IS NOT NULL)
               WHEN ${loose.sql} THEN 1 + (g.track_id IS NOT NULL)
               ELSE 0
             END AS fit
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           LEFT JOIN track_audio_features taf
             ON taf.track_id = t.id AND taf.status = 'completed'
           LEFT JOIN genre_hits g ON g.track_id = t.id
           WHERE ${sql}
             AND (t.duration_ms BETWEEN ? AND ? OR t.duration_ms <= 1000)
             AND t.id NOT IN (SELECT track_id FROM tracks_fts WHERE tracks_fts MATCH ?)
         )
         WHERE fit > 0
         ${day === null ? '' : 'ORDER BY fit DESC, (place * ?) % 1000003'}
         LIMIT ?`,
      )
      .all(
        toFtsGroup('genre_names', genres),
        ...exact.params,
        ...loose.params,
        ...params,
        FILLER_MS.min,
        FILLER_MS.max,
        unwanted,
        ...(day === null
          ? [COUNTED_FILLERS]
          : [1 + Math.floor(hashFraction(day) * 1_000_000), MAX_FILLERS]),
      );
  }

  /** Bei genug eigenen Liedern muss nichts aufgefüllt werden. */
  function needsFillers(
    occasion: Occasion,
    matches: readonly OccasionCandidate[],
  ): boolean {
    return (
      (occasion.isParty || matches.length > 0) &&
      countOccasion(occasion, matches, []).matchCount < OCCASION_TRACKS
    );
  }

  return {
    list(scope: OccasionScope): OccasionSummary[] {
      const counted = new Map<OccasionFiller, OccasionCandidate[]>();
      return OCCASIONS.map((occasion) => {
        const { id, name, description, filler } = occasion;
        const matches = findMatches(occasion, scope);
        let fillers: OccasionCandidate[] = [];
        if (needsFillers(occasion, matches)) {
          fillers = counted.get(filler) ?? findFillers(occasion, scope, null);
          counted.set(filler, fillers);
        }
        return {
          id,
          name,
          description,
          ...countOccasion(occasion, matches, fillers),
        };
      });
    },

    get(
      id: OccasionId,
      scope: OccasionMixScope,
    ): OccasionDetailResponse | null {
      const occasion = getOccasion(id);
      if (!occasion) return null;
      const { name, description } = occasion;
      const matches = findMatches(occasion, scope);
      const fillers =
        !scope.onlyMatches && needsFillers(occasion, matches)
          ? findFillers(occasion, scope, scope.day)
          : [];
      const mixed = mixOccasion(occasion, matches, fillers, {
        day: scope.day,
        mix: scope.mix ?? 0,
      });
      const byId = catalog.getActiveEnabledTracksByIds(
        mixed.tracks.map((track) => track.id),
      );
      const tracks = mixed.tracks.flatMap((track) => byId.get(track.id) ?? []);
      return {
        occasion: {
          id,
          name,
          description,
          trackCount: tracks.length,
          matchCount: mixed.matchCount,
        },
        tracks,
      };
    },
  };
}
