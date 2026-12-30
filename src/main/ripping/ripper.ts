import fs from 'node:fs';
import path from 'node:path';
import {
  IDLE_RIP,
  type RipAlbum,
  type RipSettings,
  type RipState,
} from '../../shared/rip.js';
import type { Burner } from '../burning/burner.js';
import { DesktopError, isDiskFull } from '../errors.js';
import {
  type AudioTrack,
  audioTracks,
  readCdText,
  secondsOf,
  type Toc,
  TocSchema,
} from './disc-info.js';
import { encodeTrack, makeAlbumFolder } from './files.js';
import { findAlbums, findCover, type LookupSources } from './lookup.js';

export interface RipperOptions {
  /** Ordner für die rohen Zwischendateien. */
  work: string;
  /** `null`: Dieses Betriebssystem kann nicht lesen. */
  engine: Burner | null;
  ffmpeg: string;
  sources: LookupSources;
  getSettings: () => RipSettings;
  /** Wohin, wenn kein Ordner gewählt ist. */
  getDefaultFolder: () => string;
  onChange: () => void;
  onDone: (title: string, folder: string) => void;
}

/** Liest eine Ton-CD ein: erst nachsehen, dann Titel für Titel. */
export class Ripper {
  state: RipState = IDLE_RIP;
  private disc: { toc: Toc; tracks: AudioTrack[] } | null = null;
  private abort: AbortController | null = null;

  constructor(private readonly options: RipperOptions) {
    fs.rmSync(options.work, { recursive: true, force: true });
  }

  get isBusy(): boolean {
    return this.state.phase === 'ripping';
  }

  /** Liest das Inhaltsverzeichnis und sucht die Namen dazu. */
  async look(): Promise<void> {
    if (this.isBusy || this.state.phase === 'looking') return;
    this.disc = null;
    this.show({ ...IDLE_RIP, phase: 'looking' });
    try {
      const engine = this.engine();
      const answer = await engine.run({ do: 'toc' });
      const toc = TocSchema.parse(answer.toc);
      const tracks = audioTracks(toc);
      if (tracks.length === 0) {
        throw new DesktopError('NO_AUDIO', 'Auf dieser CD ist keine Musik.');
      }
      this.disc = { toc, tracks };
      const found = await findAlbums(this.options.sources, tracks).catch(
        () => [],
      );
      const own = ownAlbum(toc, tracks);
      this.show({
        phase: 'ready',
        albums: found.length > 0 ? found : [own.album],
        source: found.length > 0 ? 'musicbrainz' : own.source,
      });
    } catch (error) {
      this.show({ phase: 'failed', problem: describe(error) });
    }
  }

  /** Startet das Einlesen und kehrt gleich zurück. */
  start(album: RipAlbum, numbers: readonly number[]): void {
    const { disc } = this;
    if (!disc || this.state.phase !== 'ready') {
      throw new DesktopError('NO_DISC', 'Lies die CD zuerst noch einmal ein.');
    }
    const chosen = disc.tracks.filter(({ number }) => numbers.includes(number));
    if (chosen.length === 0) {
      throw new DesktopError('EMPTY', 'Wähle mindestens einen Titel.');
    }
    const abort = new AbortController();
    this.abort = abort;
    this.show({ phase: 'ripping', progress: 0, done: [], problem: null });
    void this.work(disc.toc.drive, album, chosen, abort.signal);
  }

  cancel(): void {
    if (!this.abort) return;
    this.abort.abort();
    this.options.engine?.cancel();
  }

  dismiss(): void {
    if (this.isBusy) return;
    this.disc = null;
    this.show(IDLE_RIP);
  }

  close(): void {
    this.abort?.abort();
  }

  private async work(
    drive: string,
    album: RipAlbum,
    tracks: AudioTrack[],
    signal: AbortSignal,
  ): Promise<void> {
    const settings = this.options.getSettings();
    let folder: string | null = null;
    let written = 0;
    try {
      const engine = this.engine();
      await fs.promises.mkdir(this.options.work, { recursive: true });
      const cover = await this.saveCover(album.releaseId);
      folder = await makeAlbumFolder(
        settings.folder ?? this.options.getDefaultFolder(),
        album,
      );
      if (cover) {
        await fs.promises.copyFile(cover, path.join(folder, 'cover.jpg'));
      }
      const total = tracks.reduce((sum, { sectors }) => sum + sectors, 0);
      let before = 0;
      for (const { number, start, sectors } of tracks) {
        signal.throwIfAborted();
        this.show({ track: number });
        const pcm = path.join(this.options.work, `${String(number)}.pcm`);
        await engine.run(
          {
            do: 'rip',
            drive,
            start,
            sectors,
            file: pcm,
            careful: settings.isCareful,
          },
          (_, done) => {
            this.show({ progress: (before + done * sectors) / total });
          },
        );
        signal.throwIfAborted();
        await encodeTrack({
          ffmpeg: this.options.ffmpeg,
          settings,
          album,
          number,
          pcm,
          cover,
          folder,
          signal,
        });
        await fs.promises.rm(pcm, { force: true });
        written += 1;
        before += sectors;
        this.show({
          progress: before / total,
          done: [...this.state.done, number],
        });
      }
      if (settings.ejectAfter) {
        await engine.run({ do: 'eject', drive }).catch(() => undefined);
      }
      this.disc = null;
      this.show({ phase: 'done', track: null, folder });
      this.options.onDone(album.title, folder);
    } catch (error) {
      // Ein leerer Ordner nützt niemandem, fertige Titel bleiben.
      if (folder && written === 0) {
        await fs.promises.rm(folder, { recursive: true, force: true });
      }
      this.show(
        signal.aborted
          ? { phase: 'ready', track: null, progress: 0, done: [] }
          : { phase: 'failed', track: null, problem: describe(error) },
      );
    } finally {
      this.abort = null;
      await fs.promises.rm(this.options.work, { recursive: true, force: true });
    }
  }

  private async saveCover(releaseId: string | null): Promise<string | null> {
    if (!releaseId) return null;
    const data = await findCover(this.options.sources, releaseId);
    if (!data) return null;
    const file = path.join(this.options.work, 'cover.jpg');
    await fs.promises.writeFile(file, data);
    return file;
  }

  private engine(): Burner {
    const { engine } = this.options;
    if (engine) return engine;
    throw new DesktopError('UNSUPPORTED', 'Einlesen geht nur unter Windows.');
  }

  private show(change: Partial<RipState>): void {
    this.state = { ...this.state, ...change };
    this.options.onChange();
  }
}

/** Die Namen von der Scheibe selbst, sonst bloße Nummern. */
function ownAlbum(
  toc: Toc,
  tracks: AudioTrack[],
): { album: RipAlbum; source: 'cdtext' | 'none' } {
  const text = readCdText(toc.text);
  const hasText = Boolean(text.title || text.tracks.some((t) => t.title));
  return {
    source: hasText ? 'cdtext' : 'none',
    album: {
      title: text.title.slice(0, 200) || 'Unbekanntes Album',
      artist: text.artist.slice(0, 200),
      year: '',
      releaseId: null,
      tracks: tracks.map((track) => {
        const names = text.tracks[track.number - 1];
        return {
          number: track.number,
          title: (names?.title || `Titel ${String(track.number)}`).slice(
            0,
            200,
          ),
          artist: (names?.artist || text.artist).slice(0, 200),
          seconds: secondsOf(track),
        };
      }),
    },
  };
}

function describe(error: unknown): string {
  if (error instanceof DesktopError) {
    return error.message;
  }
  if (isDiskFull(error)) {
    return 'Deine Festplatte ist voll. Mach etwas Platz und versuch es noch einmal.';
  }
  console.error('Einlesen:', error);
  return 'Das Einlesen hat nicht geklappt.';
}
