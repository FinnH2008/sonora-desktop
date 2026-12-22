import type {
  Album,
  AlbumArtistCredit,
  Artist,
  Genre,
  Track,
  TrackArtistCredit,
  TrackAudioFeatures,
  TrackLyrics,
} from '@sonora/core';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { CollectionKind } from '../shared/state.js';

/** Alles, was zu einem Titel mitkommt, damit er ohne Server vollständig ist. */
export interface TrackBundle {
  track: Track;
  artists: TrackArtistCredit[];
  genres: Genre[];
  lyrics: TrackLyrics | null;
  features: TrackAudioFeatures | null;
  /** Eigene Datei dieses Rechners; sie wird nur gelesen, nie gelöscht. */
  file?: string;
}

export interface StoredTrack extends TrackBundle {
  mime: string;
  bytes: number;
  addedAt: number;
}

export interface StoredAlbum {
  album: Album;
  artists: AlbumArtistCredit[];
}

export interface StoredCollection {
  kind: CollectionKind;
  id: string;
  title: string;
  subtitle: string;
  coverId: string | null;
  trackIds: string[];
  /** Die Antwort des Servers, bei Playlists für die Detailseite. */
  detail: unknown;
  addedAt: number;
}

export interface QueueEntry {
  trackId: string;
  attempts: number;
  failed: string | null;
}

/** Ein gehörter Titel; ohne Server führt die App selbst Buch. */
export interface Play {
  id: number;
  trackId: string;
  playedAt: string;
  completed: boolean;
  positionMs: number;
}

export interface OutboxEntry {
  id: number;
  method: string;
  path: string;
  body: string | null;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS tracks (
    id TEXT PRIMARY KEY, bundle TEXT NOT NULL, mime TEXT NOT NULL,
    bytes INTEGER NOT NULL, added_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS albums (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS artists (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS covers (id TEXT PRIMARY KEY, mime TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS collections (
    kind TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL,
    subtitle TEXT NOT NULL, cover_id TEXT, track_ids TEXT NOT NULL,
    detail TEXT NOT NULL, added_at INTEGER NOT NULL,
    PRIMARY KEY (kind, id)
  );
  CREATE TABLE IF NOT EXISTS queue (
    track_id TEXT PRIMARY KEY, attempts INTEGER NOT NULL DEFAULT 0, failed TEXT
  );
  CREATE TABLE IF NOT EXISTS responses (
    key TEXT PRIMARY KEY, body TEXT NOT NULL, saved_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT, slot TEXT, method TEXT NOT NULL,
    path TEXT NOT NULL, body TEXT
  );
  CREATE TABLE IF NOT EXISTS plays (
    id INTEGER PRIMARY KEY AUTOINCREMENT, track_id TEXT NOT NULL,
    played_at TEXT NOT NULL, completed INTEGER NOT NULL,
    position_ms INTEGER NOT NULL
  );
`;

/** So viele Antworten des Servers bleiben für unterwegs liegen. */
const MAX_RESPONSES = 400;

function fileName(id: string): string {
  return createHash('sha256').update(id).digest('hex').slice(0, 32);
}

const text = (value: unknown): string =>
  typeof value === 'string' ? value : '';

/**
 * Die mitgenommene Musik eines Kontos: Dateien auf der Platte, Angaben in
 * SQLite. Titel, Alben und Künstler stehen zusätzlich im Speicher, damit
 * Listen und Suche ohne Server sofort da sind.
 */
export class Library {
  readonly tracks = new Map<string, StoredTrack>();
  readonly albums = new Map<string, StoredAlbum>();
  readonly artists = new Map<string, Artist>();
  readonly collections = new Map<string, StoredCollection>();
  readonly queue = new Map<string, QueueEntry>();
  private readonly covers = new Map<string, string>();
  private readonly db: DatabaseSync;
  private readonly audioDir: string;
  private readonly coverDir: string;

  constructor(readonly directory: string) {
    this.audioDir = path.join(directory, 'audio');
    this.coverDir = path.join(directory, 'covers');
    fs.mkdirSync(this.audioDir, { recursive: true });
    fs.mkdirSync(this.coverDir, { recursive: true });
    this.db = new DatabaseSync(path.join(directory, 'library.db'));
    this.db.exec(
      'PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 3000;',
    );
    this.db.exec(SCHEMA);
    this.load();
  }

  /** Seit wann es diese Bibliothek gibt. */
  get createdAt(): Date {
    return fs.statSync(path.join(this.directory, 'library.db')).birthtime;
  }

  close(): void {
    this.db.close();
  }

  static collectionKey(kind: CollectionKind, id: string): string {
    return `${kind}:${id}`;
  }

  audioPath(trackId: string): string {
    return this.tracks.get(trackId)?.file ?? this.ownPath(trackId);
  }

  private ownPath(trackId: string): string {
    return path.join(this.audioDir, fileName(trackId));
  }

  /** Unfertige Dateien liegen daneben, bis sie vollständig sind. */
  partialPath(trackId: string): string {
    return `${this.ownPath(trackId)}.part`;
  }

  get usedBytes(): number {
    let sum = 0;
    for (const stored of this.tracks.values()) sum += stored.bytes;
    return sum;
  }

  saveTrack(bundle: TrackBundle, mime: string, bytes: number): void {
    const id = bundle.track.id;
    const addedAt = this.tracks.get(id)?.addedAt ?? Date.now();
    this.db
      .prepare(
        'INSERT OR REPLACE INTO tracks (id, bundle, mime, bytes, added_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, JSON.stringify(bundle), mime, bytes, addedAt);
    this.tracks.set(id, { ...bundle, mime, bytes, addedAt });
    this.dequeue(id);
  }

  saveAlbum(stored: StoredAlbum): void {
    this.db
      .prepare('INSERT OR REPLACE INTO albums (id, data) VALUES (?, ?)')
      .run(stored.album.id, JSON.stringify(stored));
    this.albums.set(stored.album.id, stored);
  }

  saveArtist(artist: Artist): void {
    this.db
      .prepare('INSERT OR REPLACE INTO artists (id, data) VALUES (?, ?)')
      .run(artist.id, JSON.stringify(artist));
    this.artists.set(artist.id, artist);
  }

  async saveCover(id: string, mime: string, data: Uint8Array): Promise<void> {
    await fs.promises.writeFile(path.join(this.coverDir, fileName(id)), data);
    this.db
      .prepare('INSERT OR REPLACE INTO covers (id, mime) VALUES (?, ?)')
      .run(id, mime);
    this.covers.set(id, mime);
  }

  hasCover(id: string): boolean {
    return this.covers.has(id);
  }

  /** Sucht ein Bild zu Album, Titel oder Künstler. */
  findCover(id: string): { file: string; mime: string } | null {
    const albumId = this.tracks.get(id)?.track.albumId;
    for (const candidate of [id, albumId]) {
      const mime = candidate ? this.covers.get(candidate) : undefined;
      if (candidate && mime) {
        return { file: path.join(this.coverDir, fileName(candidate)), mime };
      }
    }
    return null;
  }

  saveCollection(collection: Omit<StoredCollection, 'addedAt'>): void {
    const key = Library.collectionKey(collection.kind, collection.id);
    const addedAt = this.collections.get(key)?.addedAt ?? Date.now();
    this.db
      .prepare(
        'INSERT OR REPLACE INTO collections (kind, id, title, subtitle, cover_id, track_ids, detail, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        collection.kind,
        collection.id,
        collection.title,
        collection.subtitle,
        collection.coverId,
        JSON.stringify(collection.trackIds),
        JSON.stringify(collection.detail ?? null),
        addedAt,
      );
    this.collections.set(key, { ...collection, addedAt });
  }

  removeCollection(kind: CollectionKind, id: string): void {
    this.db
      .prepare('DELETE FROM collections WHERE kind = ? AND id = ?')
      .run(kind, id);
    this.collections.delete(Library.collectionKey(kind, id));
  }

  /** Löscht, was in keiner Sammlung mehr steckt. Liefert die Titel davon. */
  dropOrphans(): string[] {
    const wanted = new Set<string>();
    for (const collection of this.collections.values()) {
      for (const id of collection.trackIds) wanted.add(id);
    }
    for (const id of [...this.queue.keys()]) {
      if (!wanted.has(id)) this.dequeue(id);
    }
    const dropped = [...this.tracks.keys()].filter((id) => !wanted.has(id));
    this.removeTracks(dropped);
    return dropped;
  }

  /** Vergisst Titel samt Alben, Künstlern und Bildern, die keiner mehr hat. */
  removeTracks(dropped: readonly string[]): void {
    this.transaction(() => {
      const remove = this.db.prepare('DELETE FROM tracks WHERE id = ?');
      for (const id of dropped) {
        remove.run(id);
        this.tracks.delete(id);
      }
      const albumIds = new Set<string>();
      const artistIds = new Set<string>();
      for (const { track, artists } of this.tracks.values()) {
        if (track.albumId) albumIds.add(track.albumId);
        if (track.primaryArtistId) artistIds.add(track.primaryArtistId);
        for (const credit of artists) artistIds.add(credit.artistId);
      }
      for (const [id, { album }] of this.albums) {
        if (albumIds.has(id)) {
          if (album.albumArtistId) artistIds.add(album.albumArtistId);
          continue;
        }
        this.db.prepare('DELETE FROM albums WHERE id = ?').run(id);
        this.albums.delete(id);
      }
      for (const id of [...this.artists.keys()]) {
        if (artistIds.has(id)) continue;
        this.db.prepare('DELETE FROM artists WHERE id = ?').run(id);
        this.artists.delete(id);
      }
      for (const id of [...this.covers.keys()]) {
        const inUse =
          albumIds.has(id) || artistIds.has(id) || this.tracks.has(id);
        // Angefangene Sammlungen brauchen ihr Bild schon vor dem ersten Titel.
        const isFront = [...this.collections.values()].some(
          (collection) => collection.coverId === id,
        );
        if (inUse || isFront) continue;
        this.db.prepare('DELETE FROM covers WHERE id = ?').run(id);
        this.covers.delete(id);
        fs.rmSync(path.join(this.coverDir, fileName(id)), { force: true });
      }
    });
    // Unter Windows bleibt eine Datei gesperrt, solange sie noch spielt; was
    // jetzt nicht geht, räumt der nächste Start weg.
    for (const id of dropped) {
      fs.rm(this.ownPath(id), { force: true }, () => undefined);
    }
  }

  enqueue(trackIds: readonly string[]): void {
    this.transaction(() => {
      const insert = this.db.prepare(
        'INSERT OR REPLACE INTO queue (track_id, attempts, failed) VALUES (?, 0, NULL)',
      );
      for (const trackId of trackIds) {
        if (this.tracks.has(trackId)) continue;
        insert.run(trackId);
        this.queue.set(trackId, { trackId, attempts: 0, failed: null });
      }
    });
  }

  updateQueue(entry: QueueEntry): void {
    if (!this.queue.has(entry.trackId)) return;
    this.db
      .prepare('UPDATE queue SET attempts = ?, failed = ? WHERE track_id = ?')
      .run(entry.attempts, entry.failed, entry.trackId);
    this.queue.set(entry.trackId, entry);
  }

  private dequeue(trackId: string): void {
    this.db.prepare('DELETE FROM queue WHERE track_id = ?').run(trackId);
    this.queue.delete(trackId);
  }

  rememberResponse(key: string, body: string): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO responses (key, body, saved_at) VALUES (?, ?, ?)',
      )
      .run(key, body, Date.now());
  }

  trimResponses(): void {
    this.db
      .prepare(
        'DELETE FROM responses WHERE key NOT IN (SELECT key FROM responses ORDER BY saved_at DESC LIMIT ?)',
      )
      .run(MAX_RESPONSES);
  }

  recallResponse(key: string): unknown {
    const row = this.db
      .prepare('SELECT body FROM responses WHERE key = ?')
      .get(key);
    return row ? (JSON.parse(text(row.body)) as unknown) : undefined;
  }

  /** `slot`: Von mehreren Einträgen im selben Fach zählt nur der letzte. */
  addToOutbox(
    entry: Omit<OutboxEntry, 'id'>,
    slot: string | null = null,
  ): void {
    this.transaction(() => {
      if (slot !== null) {
        this.db.prepare('DELETE FROM outbox WHERE slot = ?').run(slot);
      }
      this.db
        .prepare(
          'INSERT INTO outbox (slot, method, path, body) VALUES (?, ?, ?, ?)',
        )
        .run(slot, entry.method, entry.path, entry.body);
    });
  }

  listOutbox(): OutboxEntry[] {
    return this.db
      .prepare('SELECT id, method, path, body FROM outbox ORDER BY id')
      .all()
      .map((row) => ({
        id: Number(row.id),
        method: text(row.method),
        path: text(row.path),
        body: row.body === null ? null : text(row.body),
      }));
  }

  get outboxSize(): number {
    return Number(
      this.db.prepare('SELECT count(*) AS n FROM outbox').get()?.n ?? 0,
    );
  }

  removeFromOutbox(id: number): void {
    this.db.prepare('DELETE FROM outbox WHERE id = ?').run(id);
  }

  addPlay(play: Omit<Play, 'id'>): number {
    const { lastInsertRowid } = this.db
      .prepare(
        'INSERT INTO plays (track_id, played_at, completed, position_ms) VALUES (?, ?, ?, ?)',
      )
      .run(
        play.trackId,
        play.playedAt,
        Number(play.completed),
        play.positionMs,
      );
    return Number(lastInsertRowid);
  }

  /** Die neuesten zuerst. */
  listPlays(): Play[] {
    return this.db
      .prepare('SELECT * FROM plays ORDER BY id DESC')
      .all()
      .map((row) => ({
        id: Number(row.id),
        trackId: text(row.track_id),
        playedAt: text(row.played_at),
        completed: row.completed === 1,
        positionMs: Number(row.position_ms),
      }));
  }

  transaction(work: () => void): void {
    this.db.exec('BEGIN');
    try {
      work();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private load(): void {
    const present = new Set(fs.readdirSync(this.audioDir));
    const lost: string[] = [];
    for (const row of this.db.prepare('SELECT * FROM tracks').all()) {
      const id = text(row.id);
      const bundle = JSON.parse(text(row.bundle)) as TrackBundle;
      if (!present.delete(fileName(id)) && !bundle.file) {
        lost.push(id);
        continue;
      }
      this.tracks.set(id, {
        ...bundle,
        mime: text(row.mime),
        bytes: Number(row.bytes),
        addedAt: Number(row.added_at),
      });
    }
    // Reste abgebrochener Downloads und gelöschter Titel.
    for (const name of present) {
      fs.rmSync(path.join(this.audioDir, name), { force: true });
    }
    for (const row of this.db.prepare('SELECT * FROM albums').all()) {
      this.albums.set(text(row.id), JSON.parse(text(row.data)) as StoredAlbum);
    }
    for (const row of this.db.prepare('SELECT * FROM artists').all()) {
      this.artists.set(text(row.id), JSON.parse(text(row.data)) as Artist);
    }
    for (const row of this.db.prepare('SELECT * FROM covers').all()) {
      this.covers.set(text(row.id), text(row.mime));
    }
    for (const row of this.db.prepare('SELECT * FROM collections').all()) {
      const collection: StoredCollection = {
        kind: text(row.kind) as CollectionKind,
        id: text(row.id),
        title: text(row.title),
        subtitle: text(row.subtitle),
        coverId: row.cover_id === null ? null : text(row.cover_id),
        trackIds: JSON.parse(text(row.track_ids)) as string[],
        detail: JSON.parse(text(row.detail)) as unknown,
        addedAt: Number(row.added_at),
      };
      this.collections.set(
        Library.collectionKey(collection.kind, collection.id),
        collection,
      );
    }
    for (const row of this.db.prepare('SELECT * FROM queue').all()) {
      this.queue.set(text(row.track_id), {
        trackId: text(row.track_id),
        attempts: Number(row.attempts),
        failed: row.failed === null ? null : text(row.failed),
      });
    }
    // Von Hand gelöschte Dateien kommen wieder in die Warteschlange.
    for (const id of lost) {
      this.db.prepare('DELETE FROM tracks WHERE id = ?').run(id);
    }
    this.enqueue(lost);
  }
}
