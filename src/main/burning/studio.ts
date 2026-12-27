import type {
  AlbumDetailResponse,
  FavoritesResponse,
  PlaylistDetailResponse,
  SearchResponse,
  Track,
} from '@sonora/core';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  type BurnerState,
  type BurnJob,
  type BurnPhase,
  type Disc,
  type DiscPlan,
  type DiscTrack,
  type DriveView,
  isBurning,
  MP3_KBPS,
  splitTracks,
  USUAL_SECTORS,
} from '../../shared/disc.js';
import { DesktopError, isDiskFull } from '../errors.js';
import { Burner, type BurnStep, type LaunchBurner } from './burner.js';
import { makeCdText, toLatin } from './cd-text.js';
import {
  prepareFiles,
  type PrepareOptions,
  prepareSound,
  type ReadMusic,
  SECTOR_BYTES,
} from './prepare.js';
import { DiscShelf, SHELF_COVERS } from './shelf.js';

/** Schneller brennt ungenauer; bei Musik zählt, dass jeder Player sie liest. */
const SOUND_SPEED = 24;
const PARALLEL_READS = 6;
const COVER_SIZE = 512;
/** Mehr Bilder zeigt keine Hülle. */
const MAX_COVERS = 36;
const SAME_LENGTH_MS = 3000;
const MAX_LABEL = 16;

const PHASES: Record<BurnStep, BurnPhase> = {
  prepare: 'starting',
  write: 'burning',
  finish: 'closing',
  erase: 'erasing',
};

export type DiscSource =
  { kind: 'album' | 'playlist'; id: string } | { kind: 'favorites' };

export interface StudioOptions {
  directory: string;
  /** `null`: Dieses Betriebssystem kann nicht brennen. */
  launchBurner: LaunchBurner | null;
  ffmpeg: string;
  read: ReadMusic;
  /** Wo die Musik gerade herkommt: ein Server oder dieser Rechner. */
  getHome: () => string;
  onChange: () => void;
  onDone: (title: string, isLast: boolean) => void;
}

interface Running {
  abort: AbortController;
  /** Weckt den Vorgang, sobald der nächste Rohling liegt. */
  onDisc: (() => void) | null;
}

function toDiscTrack(track: Track): DiscTrack {
  const seconds = track.durationMs / 1000;
  return {
    id: track.id,
    title: track.title,
    artist: track.artistName ?? '',
    album: track.albumTitle ?? '',
    durationMs: track.durationMs,
    mp3Bytes:
      track.codec === 'mp3'
        ? track.fileSizeBytes
        : Math.round((seconds * MP3_KBPS * 1000) / 8),
    cover: track.coverArtPath
      ? `/api/v1/cover/${encodeURIComponent(track.albumId ?? track.id)}?size=${String(COVER_SIZE)}`
      : null,
  };
}

function plain(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase();
}

async function inBatches<T, R>(
  items: readonly T[],
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  for (let at = 0; at < items.length; at += PARALLEL_READS) {
    results.push(
      ...(await Promise.all(items.slice(at, at + PARALLEL_READS).map(work))),
    );
  }
  return results;
}

/** Vom Entwurf bis zur fertigen CD im Regal. */
export class BurnStudio {
  private readonly shelf: DiscShelf;
  private readonly burner: Burner | null;
  private readonly workDirectory: string;
  private job: BurnJob | null = null;
  private running: Running | null = null;

  constructor(private readonly options: StudioOptions) {
    this.shelf = new DiscShelf(options.directory);
    this.workDirectory = path.join(options.directory, 'arbeit');
    // Nach einem Absturz läge hier noch fast ein Gigabyte.
    fs.rmSync(this.workDirectory, { recursive: true, force: true });
    this.burner = options.launchBurner
      ? new Burner(options.launchBurner, () => {
          this.running?.onDisc?.();
          options.onChange();
        })
      : null;
  }

  get state(): BurnerState {
    return {
      isSupported: this.burner !== null,
      drives: this.burner?.drives ?? null,
      job: this.job,
      shelf: { count: this.shelf.count, revision: this.shelf.revision },
    };
  }

  get isBusy(): boolean {
    return isBurning(this.job);
  }

  watch(isWatched: boolean): void {
    this.burner?.watch(isWatched);
  }

  close(): void {
    this.running?.abort.abort();
    this.burner?.close();
  }

  list(): Disc[] {
    return this.shelf.list();
  }

  coverFile(name: string): string | null {
    return this.shelf.coverFile(name);
  }

  /** Ein Entwurf aus einem Album, einer Playlist oder den Favoriten. */
  async plan(source: DiscSource): Promise<DiscPlan> {
    const draft = (
      title: string,
      subtitle: string,
      tracks: Track[],
      isMixed: boolean,
    ): DiscPlan => ({
      id: null,
      title,
      subtitle,
      format: 'audio',
      style: isMixed ? 'mosaic' : 'cover',
      isLevelled: isMixed,
      tracks: tracks.map(toDiscTrack),
    });
    if (source.kind === 'favorites') {
      const { tracks } =
        await this.readJson<FavoritesResponse>('/api/v1/favorites');
      return draft('Favoriten', '', tracks, true);
    }
    const id = encodeURIComponent(source.id);
    if (source.kind === 'album') {
      const { album, artists, tracks } =
        await this.readJson<AlbumDetailResponse>(`/api/v1/albums/${id}`);
      return draft(
        album.title,
        artists.map(({ artistName }) => artistName).join(', '),
        tracks,
        false,
      );
    }
    const { playlist, entries } = await this.readJson<PlaylistDetailResponse>(
      `/api/v1/playlists/${id}`,
    );
    const tracks = entries.map(({ track }) => track);
    const albums = new Set(tracks.map(({ albumId }) => albumId));
    return draft(playlist.name, '', tracks, albums.size > 1);
  }

  async save(plan: DiscPlan): Promise<Disc> {
    const disc = this.shelf.put(
      { ...plan, tracks: await this.keepCovers(plan.tracks) },
      this.options.getHome(),
    );
    this.options.onChange();
    return disc;
  }

  remove(id: string): void {
    this.shelf.remove(id);
    this.options.onChange();
  }

  /** Legt aus einer CD eine Playlist an und nennt ihre Kennung. */
  async makePlaylist(
    plan: DiscPlan,
    post: (path: string, body: unknown) => Promise<unknown>,
  ): Promise<{ id: string; missing: string[] }> {
    const { found, missing } = await this.locate(plan);
    if (found.length === 0) {
      throw new DesktopError(
        'MISSING',
        'Von dieser CD ist kein Titel mehr in deiner Musik.',
      );
    }
    const { playlist } = (await post('/api/v1/playlists', {
      name: plan.title,
    })) as { playlist: { id: string } };
    const target = `/api/v1/playlists/${encodeURIComponent(playlist.id)}/tracks`;
    // Der Reihe nach, sonst geriete die Reihenfolge durcheinander.
    for (const { id } of found) await post(target, { trackId: id });
    return { id: playlist.id, missing };
  }

  async eject(): Promise<void> {
    const drive = this.burner?.drives?.[0];
    if (this.burner && drive && !this.isBusy) {
      await this.burner.run({ do: 'eject', drive: drive.id });
    }
  }

  /** Startet das Brennen und kehrt gleich zurück; der Stand folgt laufend. */
  burn(plan: DiscPlan, { mayErase }: { mayErase: boolean }): void {
    const { burner } = this;
    if (!burner) {
      throw new DesktopError('UNSUPPORTED', 'Brennen geht nur unter Windows.');
    }
    if (this.running) {
      throw new DesktopError('BUSY', 'Es wird schon eine CD gebrannt.');
    }
    const drive = this.findDrive(mayErase);
    const { parts, tooLong } = splitTracks(
      plan.tracks,
      plan.format,
      drive.sectors || USUAL_SECTORS,
    );
    if (tooLong[0]) {
      throw new DesktopError(
        'TOO_LONG',
        `„${tooLong[0].title}“ ist allein schon länger als eine CD.`,
      );
    }
    if (parts.length === 0) {
      throw new DesktopError('EMPTY', 'Auf dieser CD ist noch keine Musik.');
    }
    const running: Running = { abort: new AbortController(), onDisc: null };
    this.running = running;
    this.job = {
      plan,
      part: 0,
      parts: parts.length,
      phase: 'loading',
      progress: 0,
      problem: null,
    };
    void this.finish(this.work(burner, plan, parts, running, mayErase));
    this.options.onChange();
  }

  /** Bricht ab. Eine angefangene CD ist danach leider nicht mehr zu retten. */
  cancel(): void {
    if (!this.running) return;
    this.running.abort.abort();
    this.burner?.cancel();
  }

  /** Räumt das Ergebnis weg, sobald es jemand gesehen hat. */
  dismiss(): void {
    if (this.running) return;
    this.job = null;
    this.options.onChange();
  }

  // ---------------------------------------------------------------------------

  private async work(
    burner: Burner,
    plan: DiscPlan,
    parts: DiscTrack[][],
    running: Running,
    mayErase: boolean,
  ): Promise<void> {
    const { signal } = running.abort;
    const { found, missing } = await this.locate(plan);
    if (missing[0]) {
      const names = plan.tracks.filter(({ id }) => missing.includes(id));
      throw new DesktopError(
        'MISSING',
        names.length === 1
          ? `„${names[0]?.title ?? ''}“ ist nicht mehr in deiner Musik. Nimm den Titel von der CD, dann geht es weiter.`
          : `${String(names.length)} Titel sind nicht mehr in deiner Musik. Nimm sie von der CD, dann geht es weiter.`,
      );
    }
    signal.throwIfAborted();
    const disc = await this.save({ ...plan, tracks: found });
    let from = 0;
    for (const [part, { length }] of parts.entries()) {
      const tracks = found.slice(from, from + length);
      from += length;
      this.show({ part, phase: 'loading', progress: 0 });
      await this.tidy();
      await fs.promises.mkdir(this.workDirectory, { recursive: true });
      const title =
        parts.length > 1 ? `${plan.title} ${String(part + 1)}` : plan.title;
      const start = await this.prepare(burner, plan, title, tracks, signal);
      if (part > 0) await this.nextDisc(running);
      const drive = this.findDrive(part === 0 && mayErase);
      const onProgress = (step: BurnStep, progress: number) => {
        this.show({ phase: PHASES[step], progress });
      };
      if (drive.disc === 'rewritable') {
        this.show({ phase: 'erasing', progress: 0 });
        await burner.run({ do: 'erase', drive: drive.id }, onProgress);
        signal.throwIfAborted();
      }
      this.show({ phase: 'starting', progress: 0 });
      await start(drive, onProgress);
      const isLast = part === parts.length - 1;
      if (isLast) this.shelf.markBurnt(disc.id);
      await burner.run({ do: 'eject', drive: drive.id }).catch(() => undefined);
      this.options.onDone(title, isLast);
    }
  }

  /** Bereitet eine CD vor und gibt zurück, wie sie dann gebrannt wird. */
  private async prepare(
    burner: Burner,
    plan: DiscPlan,
    title: string,
    tracks: DiscTrack[],
    signal: AbortSignal,
  ) {
    await this.checkSpace(plan, tracks);
    const options: PrepareOptions = {
      tracks,
      isLevelled: plan.isLevelled,
      directory: this.workDirectory,
      ffmpeg: this.options.ffmpeg,
      read: this.options.read,
      signal,
      onProgress: (progress) => {
        this.show({ progress });
      },
    };
    type OnProgress = (step: BurnStep, done: number) => void;
    if (plan.format === 'mp3') {
      const { folder } = await prepareFiles(options);
      const label = toLatin(title).slice(0, MAX_LABEL).trim() || 'Sonora';
      return (drive: DriveView, onProgress: OnProgress) =>
        burner.run({ do: 'files', drive: drive.id, folder, label }, onProgress);
    }
    const { pcm, sectors } = await prepareSound(options);
    const text = path.join(this.workDirectory, 'text.bin');
    await fs.promises.writeFile(
      text,
      makeCdText({ title, artist: plan.subtitle, tracks }),
    );
    const total = sectors.reduce((sum, count) => sum + count, 0);
    return (drive: DriveView, onProgress: OnProgress) => {
      if (drive.sectors > 0 && total > drive.sectors) {
        throw new DesktopError(
          'TOO_LONG',
          'Die Musik passt nicht auf diesen Rohling. Nimm einen mit 80 Minuten.',
        );
      }
      return burner.run(
        {
          do: 'sound',
          drive: drive.id,
          pcm,
          tracks: sectors,
          text,
          speed: SOUND_SPEED,
        },
        onProgress,
      );
    };
  }

  private async checkSpace(plan: DiscPlan, tracks: DiscTrack[]) {
    const bytes = tracks.reduce(
      (sum, { durationMs, mp3Bytes }) =>
        sum +
        (plan.format === 'mp3'
          ? mp3Bytes
          : (durationMs / 1000) * 75 * SECTOR_BYTES),
      300_000_000,
    );
    const { bavail, bsize } = await fs.promises.statfs(this.options.directory);
    const missing = bytes - bavail * bsize;
    if (missing > 0) {
      throw new DesktopError(
        'DISK_FULL',
        `Zum Vorbereiten fehlen auf deiner Festplatte ${String(Math.ceil(missing / 100_000_000) / 10).replace('.', ',')} GB. Mach etwas Platz und versuch es noch einmal.`,
      );
    }
  }

  /** Wartet, bis die fertige CD draußen ist und ein neuer Rohling liegt. */
  private async nextDisc(running: Running): Promise<void> {
    const { signal } = running.abort;
    this.show({ phase: 'waiting', progress: 1 });
    await new Promise<void>((resolve) => {
      running.onDisc = () => {
        if (signal.aborted || this.drive('blank')) resolve();
      };
      signal.addEventListener('abort', running.onDisc);
      running.onDisc();
    });
    running.onDisc = null;
    signal.throwIfAborted();
  }

  private drive(disc: DriveView['disc']): DriveView | undefined {
    return this.burner?.drives?.find((drive) => drive.disc === disc);
  }

  private findDrive(mayErase: boolean): DriveView {
    const drive =
      this.drive('blank') ?? (mayErase ? this.drive('rewritable') : undefined);
    if (drive) return drive;
    throw new DesktopError(
      'NO_DISC',
      this.burner?.drives?.length === 0
        ? 'An diesem Rechner ist kein CD-Brenner angeschlossen.'
        : 'Leg einen leeren Rohling ein.',
    );
  }

  private show(change: Partial<BurnJob>): void {
    if (!this.job) return;
    this.job = { ...this.job, ...change };
    this.options.onChange();
  }

  /** Erst wenn alles weggeräumt ist, gilt der Vorgang als beendet. */
  private async finish(work: Promise<void>): Promise<void> {
    let end: Partial<BurnJob> | null = { phase: 'done', progress: 1 };
    try {
      await work;
    } catch (error) {
      end = this.running?.abort.signal.aborted
        ? null
        : { phase: 'failed', problem: this.describe(error) };
    }
    await this.tidy();
    this.running = null;
    this.job = end && this.job ? { ...this.job, ...end } : null;
    this.options.onChange();
  }

  private async tidy(): Promise<void> {
    await fs.promises
      .rm(this.workDirectory, { recursive: true, force: true, maxRetries: 3 })
      .catch(() => undefined);
  }

  private describe(error: unknown): string {
    if (error instanceof DesktopError) return error.message;
    console.error('Brennen:', error);
    return isDiskFull(error)
      ? 'Die Festplatte ist voll. Mach etwas Platz und versuch es noch einmal.'
      : 'Beim Vorbereiten ist etwas schiefgegangen. Versuch es noch einmal.';
  }

  private async readJson<T>(address: string): Promise<T> {
    const response = await this.options.read(
      address,
      AbortSignal.timeout(20_000),
    );
    if (!response.ok) {
      throw new DesktopError(
        'NOT_FOUND',
        'Diese Musik ist gerade nicht zu erreichen.',
        response.status,
      );
    }
    return (await response.json()) as T;
  }

  /**
   * Findet die Titel einer CD wieder, auch wenn sie inzwischen eine andere
   * Kennung haben, etwa nach dem Umzug auf einen Server.
   */
  private async locate(
    plan: DiscPlan,
  ): Promise<{ found: DiscTrack[]; missing: string[] }> {
    const saved = this.shelf.find(plan.id);
    const isHome = !saved || saved.home === this.options.getHome();
    const signal = AbortSignal.timeout(60_000);
    const missing: string[] = [];
    const found = await inBatches(plan.tracks, async (track) => {
      if (isHome) {
        const response = await this.options.read(
          `/api/v1/tracks/${encodeURIComponent(track.id)}`,
          signal,
        );
        await response.body?.cancel();
        if (response.ok) return track;
        if (response.status !== 404) {
          throw new DesktopError(
            'UNREACHABLE',
            'Deine Musik ist gerade nicht zu erreichen. Versuch es gleich noch einmal.',
          );
        }
      }
      const query = new URLSearchParams({ q: track.title, limit: '50' });
      const { tracks } = await this.readJson<SearchResponse>(
        `/api/v1/search?${query.toString()}`,
      );
      const match = tracks.find(
        (other) =>
          plain(other.title) === plain(track.title) &&
          plain(other.artistName ?? '') === plain(track.artist) &&
          Math.abs(other.durationMs - track.durationMs) < SAME_LENGTH_MS,
      );
      if (match) return { ...track, id: match.id };
      missing.push(track.id);
      return null;
    });
    return { found: found.filter((track) => track !== null), missing };
  }

  /** Nimmt die Bilder mit ins Regal, damit sie dort immer da sind. */
  private async keepCovers(tracks: DiscTrack[]): Promise<DiscTrack[]> {
    const home = this.options.getHome();
    const addresses = [
      ...new Set(
        tracks.flatMap(({ cover }) =>
          cover && !cover.startsWith(SHELF_COVERS) ? [cover] : [],
        ),
      ),
    ];
    const kept = new Map<string, string>();
    const signal = AbortSignal.timeout(30_000);
    await inBatches(addresses.slice(0, MAX_COVERS), async (address) => {
      try {
        const response = await this.options.read(address, signal);
        const type = /^image\/(jpeg|png|webp)/.exec(
          response.headers.get('content-type') ?? '',
        )?.[1];
        if (!response.ok || !type) {
          await response.body?.cancel();
          return;
        }
        const name = `${createHash('sha256')
          .update(`${home}|${address}`)
          .digest('hex')
          .slice(0, 24)}.${type === 'jpeg' ? 'jpg' : type}`;
        const file = this.shelf.coverFile(name);
        if (!file) return;
        await fs.promises.writeFile(
          file,
          new Uint8Array(await response.arrayBuffer()),
        );
        kept.set(address, `${SHELF_COVERS}${name}`);
      } catch {
        // Ohne Bild bleibt die Fläche farbig.
      }
    });
    return tracks.map((track) => ({
      ...track,
      cover: track.cover && (kept.get(track.cover) ?? track.cover),
    }));
  }
}
