import type {
  AudiobookDetail,
  PodcastEpisode,
  SaveSpokenProgressRequest,
  SpokenChapter,
  SpokenKind,
  SpokenProgress,
} from '@sonora/core';
import {
  currentTurn,
  onTurnChange,
  takeTurn,
} from '../../../player/audio-turn.js';
import {
  chapterAt,
  type ChapterSpan,
  isAsGoodAsFinished,
  partAt,
  rewindAfterPause,
} from './timeline.js';

export type SpokenItem =
  | { kind: 'book'; book: AudiobookDetail }
  | { kind: 'episode'; episode: PodcastEpisode };

export type SleepTimer =
  | { kind: 'time'; startedAt: number; until: number }
  | { kind: 'chapter'; endSec: number };

export interface SpokenState {
  item: SpokenItem | null;
  isPlaying: boolean;
  /** Es soll laufen, aber es fehlt noch Ton. */
  isWaiting: boolean;
  rate: number;
  durationSec: number;
  error: string | null;
  sleep: SleepTimer | null;
}

export interface SpokenPlayerOptions {
  createAudio: () => HTMLAudioElement;
  getUrl: (item: SpokenItem, partIndex: number) => string;
  save: (
    progress: SaveSpokenProgressRequest,
  ) => Promise<{ progress: SpokenProgress }>;
  /** Der letzte Stand vom Server, falls inzwischen ein anderes Gerät dran war. */
  fetchProgress: (item: SpokenItem) => Promise<SpokenProgress | null>;
  /** Bild für Sperrbildschirm und Medientasten. */
  getArtwork: (item: SpokenItem) => string | null;
  loadRate: (kind: SpokenKind) => number;
  storeRate: (kind: SpokenKind, rate: number) => void;
  now?: () => number;
}

export const SKIP_SEC = 30;
export const MIN_RATE = 0.7;
export const MAX_RATE = 2.5;

const SAVE_EVERY_MS = 10_000;
const SAVE_AFTER_SEEK_MS = 900;
const RETRY_AFTER_MS = [800, 2500, 7000];
/** So lange wird es vor dem Einschlafen leiser. */
const FADE_SEC = 12;
/** Ab dieser Pause lohnt die Frage, ob woanders weitergehört wurde. */
const ASK_AGAIN_AFTER_MS = 60_000;
/** Eine Zehntelsekunde Stille: iPhones erlauben Ton nur direkt beim Tippen. */
const SILENCE =
  'data:audio/wav;base64,UklGRkQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';

const IDLE: SpokenState = {
  item: null,
  isPlaying: false,
  isWaiting: false,
  rate: 1,
  durationSec: 0,
  error: null,
  sleep: null,
};

export const itemId = (item: SpokenItem): string =>
  item.kind === 'book' ? item.book.id : item.episode.id;

export const itemChapters = (item: SpokenItem): readonly SpokenChapter[] =>
  item.kind === 'book' ? item.book.chapters : item.episode.chapters;

const itemProgress = (item: SpokenItem) =>
  (item.kind === 'book' ? item.book : item.episode).progress;

const itemDuration = (item: SpokenItem) =>
  (item.kind === 'book' ? item.book : item.episode).durationSec ?? 0;

/**
 * Spielt Bücher und Folgen. Bewusst ohne Web Audio: So läuft es auch auf dem
 * iPhone bei gesperrtem Bildschirm einfach weiter. Ein Buch aus vielen Dateien
 * verhält sich nach außen wie ein einziges langes Stück.
 */
export class SpokenPlayer {
  private state = IDLE;
  private positionSec = 0;
  private readonly stateListeners = new Set<() => void>();
  private readonly timeListeners = new Set<() => void>();
  private readonly saveListeners = new Set<
    (item: SpokenItem, progress: SpokenProgress) => void
  >();
  private audio: HTMLAudioElement | null = null;
  private volume = 1;
  private partIndex = 0;
  /** Stelle in der Datei, sobald sie weit genug geladen ist. */
  private pendingSec: number | null = null;
  /** Wohin gesprungen wurde; manche iPhones vergessen das beim Laden. */
  private wantedSec: number | null = null;
  /** Im Stillen abgerissen; beim nächsten Abspielen neu laden. */
  private needsReload = false;
  /** Beim Dateiwechsel meldet der Browser Pausen, die keine sind. */
  private isSwitching = false;
  private isUnlocked = false;
  private pausedAt = 0;
  private savedAt = 0;
  private savedSec = -1;
  private retries = 0;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private shownChapter = -2;

  constructor(private readonly options: SpokenPlayerOptions) {
    onTurnChange(() => {
      if (currentTurn() !== 'spoken') this.pause();
    });
  }

  readonly getState = (): SpokenState => this.state;
  readonly getPosition = (): number => this.positionSec;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  };
  readonly subscribeTime = (listener: () => void): (() => void) => {
    this.timeListeners.add(listener);
    return () => this.timeListeners.delete(listener);
  };
  /** Meldet, was der Server sich gemerkt hat. */
  readonly onSaved = (
    listener: (item: SpokenItem, progress: SpokenProgress) => void,
  ): (() => void) => {
    this.saveListeners.add(listener);
    return () => this.saveListeners.delete(listener);
  };

  get chapter(): ChapterSpan | null {
    const { item, durationSec } = this.state;
    return item
      ? chapterAt(itemChapters(item), this.positionSec, durationSec)
      : null;
  }

  /** Direkt im Tipp aufrufen, bevor etwas nachgeladen wird. */
  unlock(): void {
    if (this.isUnlocked) return;
    const audio = this.element();
    this.isSwitching = true;
    audio.src = SILENCE;
    void audio.play().catch(() => undefined);
  }

  start(item: SpokenItem, fromSec?: number): void {
    const current = this.state.item;
    if (current && itemId(current) === itemId(item)) {
      if (fromSec !== undefined) this.moveTo(fromSec);
      if (!this.state.isPlaying) this.play();
      return;
    }
    this.save();
    const progress = itemProgress(item);
    const from =
      fromSec ?? (progress && !progress.isFinished ? progress.positionSec : 0);
    this.savedSec = -1;
    this.shownChapter = -2;
    this.pausedAt = 0;
    this.set({
      item,
      durationSec: itemDuration(item),
      rate: this.options.loadRate(item.kind),
      error: null,
      sleep: this.state.sleep?.kind === 'time' ? this.state.sleep : null,
    });
    takeTurn('spoken');
    this.load(from, true);
  }

  toggle(): void {
    if (this.state.isPlaying) this.pause();
    else this.play();
  }

  play(): void {
    const { item } = this.state;
    if (!item) return;
    const pausedMs = this.pausedAt ? this.now() - this.pausedAt : 0;
    this.pausedAt = 0;
    takeTurn('spoken');
    const { durationSec } = this.state;
    if (durationSec > 0 && this.positionSec >= durationSec - 1) {
      this.load(0, true);
      return;
    }
    const back = rewindAfterPause(pausedMs);
    if (back > 0) this.moveTo(this.positionSec - back);
    if (this.needsReload || !this.element().src) {
      this.load(this.positionSec, true);
    } else {
      this.set({ isPlaying: true });
      this.playElement();
    }
    if (pausedMs > ASK_AGAIN_AFTER_MS) void this.followOtherDevice(item);
  }

  pause(): void {
    if (!this.state.isPlaying) return;
    this.cancelRetry();
    this.pausedAt = this.now();
    this.set({ isPlaying: false, isWaiting: false });
    this.isSwitching = false;
    this.element().pause();
    this.save();
  }

  /** Räumt auf und merkt sich die Stelle, zum Beispiel beim Schließen der Leiste. */
  stop(): void {
    this.pause();
    this.save();
    this.cancelRetry();
    this.audio?.removeAttribute('src');
    this.set({ ...IDLE });
    this.positionSec = 0;
    this.emitTime();
  }

  skip(seconds: number): void {
    this.seek(this.positionSec + seconds);
  }

  seek(seconds: number): void {
    if (!this.state.item) return;
    this.moveTo(seconds);
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.save();
    }, SAVE_AFTER_SEEK_MS);
  }

  setRate(rate: number): void {
    const next =
      Math.round(Math.min(MAX_RATE, Math.max(MIN_RATE, rate)) * 100) / 100;
    this.set({ rate: next });
    if (this.audio) this.audio.playbackRate = next;
    if (this.state.item) this.options.storeRate(this.state.item.kind, next);
    this.syncPositionState();
  }

  /** `null` schaltet den Timer aus, `'chapter'` hört am Kapitelende auf. */
  setSleep(minutes: number | 'chapter' | null): void {
    const now = this.now();
    let sleep: SleepTimer | null = null;
    if (typeof minutes === 'number') {
      sleep = { kind: 'time', startedAt: now, until: now + minutes * 60_000 };
    } else if (minutes === 'chapter') {
      const { durationSec } = this.state;
      sleep = { kind: 'chapter', endSec: this.chapter?.endSec ?? durationSec };
    }
    this.set({ sleep });
    this.applyVolume();
  }

  /** Lautstärke der ganzen App, 0 bis 1. */
  setVolume(volume: number): void {
    this.volume = Math.min(1, Math.max(0, volume));
    this.applyVolume();
  }

  /** Schickt die Stelle los, wenn sie sich geändert hat. */
  save(): void {
    const { item, durationSec } = this.state;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (!item) return;
    const positionSec = Math.round(this.positionSec * 10) / 10;
    if (Math.abs(positionSec - this.savedSec) < 0.5) return;
    const isFinished = isAsGoodAsFinished(positionSec, durationSec);
    this.savedSec = positionSec;
    this.savedAt = this.now();
    this.options
      .save({ kind: item.kind, id: itemId(item), positionSec, isFinished })
      .then(({ progress }) => {
        for (const listener of [...this.saveListeners])
          listener(item, progress);
      })
      .catch(() => {
        // Beim nächsten Mal wieder; bis dahin weiß es wenigstens dieses Gerät.
        this.savedSec = -1;
      });
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private set(patch: Partial<SpokenState>): void {
    this.state = { ...this.state, ...patch };
    this.syncMediaSession();
    for (const listener of [...this.stateListeners]) listener();
  }

  private emitTime(): void {
    for (const listener of [...this.timeListeners]) listener();
  }

  private element(): HTMLAudioElement {
    if (this.audio) return this.audio;
    const audio = this.options.createAudio();
    this.audio = audio;
    audio.preload = 'auto';
    audio.addEventListener('loadedmetadata', () => {
      this.handleMetadata(audio);
    });
    audio.addEventListener('canplay', () => {
      const wanted = this.wantedSec;
      this.wantedSec = null;
      if (wanted !== null && Math.abs(audio.currentTime - wanted) > 3) {
        audio.currentTime = wanted;
      }
    });
    audio.addEventListener('timeupdate', () => {
      this.handleTime(audio);
    });
    audio.addEventListener('playing', () => {
      if (audio.src === SILENCE) return;
      this.isUnlocked = true;
      this.isSwitching = false;
      this.retries = 0;
      this.set({ isWaiting: false, error: null });
      this.syncPositionState();
    });
    audio.addEventListener('waiting', () => {
      if (this.state.isPlaying) this.set({ isWaiting: true });
    });
    audio.addEventListener('pause', () => {
      // Kopfhörer raus oder ein Anruf: Das hält auch hier an.
      if (!this.isSwitching && !audio.ended) this.pause();
    });
    audio.addEventListener('ended', () => {
      this.handleEnded(audio);
    });
    audio.addEventListener('error', () => {
      if (audio.src !== SILENCE) this.handleError();
    });
    return audio;
  }

  private startOf(partIndex: number): number {
    const { item } = this.state;
    return item?.kind === 'book'
      ? (item.book.parts[partIndex]?.startSec ?? 0)
      : 0;
  }

  /** Springt, ohne die Datei zu wechseln, wenn es dieselbe ist. */
  private moveTo(seconds: number): void {
    const { item, durationSec, isPlaying } = this.state;
    if (!item) return;
    const target = Math.max(
      0,
      durationSec > 0 ? Math.min(seconds, durationSec - 0.5) : seconds,
    );
    const nextPart = item.kind === 'book' ? partAt(item.book.parts, target) : 0;
    const audio = this.element();
    if (nextPart !== this.partIndex || !audio.src || this.needsReload) {
      this.load(target, isPlaying);
      return;
    }
    this.positionSec = target;
    const inFile = target - this.startOf(nextPart);
    if (this.pendingSec !== null || audio.readyState === 0) {
      this.pendingSec = inFile;
    } else {
      this.wantedSec = null;
      audio.currentTime = inFile;
    }
    this.followSleepingChapter();
    this.emitTime();
    this.showChapter();
    this.syncPositionState();
  }

  private load(seconds: number, shouldPlay: boolean): void {
    const { item, rate } = this.state;
    if (!item) return;
    this.cancelRetry();
    this.needsReload = false;
    this.wantedSec = null;
    const audio = this.element();
    this.partIndex =
      item.kind === 'book' ? partAt(item.book.parts, seconds) : 0;
    this.positionSec = Math.max(0, seconds);
    this.pendingSec = this.positionSec - this.startOf(this.partIndex);
    this.isSwitching = true;
    audio.src = this.options.getUrl(item, this.partIndex);
    audio.defaultPlaybackRate = rate;
    audio.playbackRate = rate;
    this.applyVolume();
    this.set({ isPlaying: shouldPlay, isWaiting: shouldPlay, error: null });
    this.followSleepingChapter();
    this.emitTime();
    this.showChapter();
    if (shouldPlay) this.playElement();
  }

  private playElement(): void {
    this.element()
      .play()
      .catch((err: unknown) => {
        const name = err instanceof Error ? err.name : '';
        // Ein Wechsel mittendrin bricht das alte Abspielen ab, das ist gewollt.
        if (name === 'AbortError' || !this.state.isPlaying) return;
        if (name === 'NotAllowedError') {
          this.isSwitching = false;
          this.pausedAt = this.now();
          this.set({ isPlaying: false, isWaiting: false });
        }
      });
  }

  private handleMetadata(audio: HTMLAudioElement): void {
    if (audio.src === SILENCE) return;
    const { item, rate } = this.state;
    audio.playbackRate = rate;
    // Feeds irren sich gern bei der Länge, die Datei nicht.
    if (
      item?.kind === 'episode' &&
      Number.isFinite(audio.duration) &&
      audio.duration > 0
    ) {
      this.set({ durationSec: audio.duration });
    }
    if (this.pendingSec !== null) {
      const target = this.pendingSec;
      this.pendingSec = null;
      if (target > 0.3) {
        this.wantedSec = target;
        audio.currentTime = target;
      }
    }
    this.syncPositionState();
  }

  private handleTime(audio: HTMLAudioElement): void {
    if (
      audio.src === SILENCE ||
      this.pendingSec !== null ||
      !this.state.item ||
      audio.seeking
    ) {
      return;
    }
    this.positionSec = this.startOf(this.partIndex) + audio.currentTime;
    this.emitTime();
    this.showChapter();
    if (!this.state.isPlaying) return;
    if (this.checkSleep()) return;
    if (this.now() - this.savedAt >= SAVE_EVERY_MS) this.save();
  }

  private handleEnded(audio: HTMLAudioElement): void {
    const { item } = this.state;
    if (audio.src === SILENCE || !item) return;
    const next =
      item.kind === 'book' ? item.book.parts[this.partIndex + 1] : undefined;
    if (next) {
      this.positionSec = next.startSec;
      // Auch beim Einschlafen schon bereitlegen, sonst begänne die alte Datei neu.
      const isAsleep = this.checkSleep();
      this.load(next.startSec, !isAsleep);
      return;
    }
    this.positionSec = this.state.durationSec;
    this.pausedAt = this.now();
    this.set({ isPlaying: false, isWaiting: false, sleep: null });
    this.emitTime();
    this.save();
  }

  private handleError(): void {
    this.needsReload = true;
    if (!this.state.isPlaying) return;
    const wait = RETRY_AFTER_MS[this.retries];
    this.retries += 1;
    if (wait === undefined) {
      this.retries = 0;
      this.pausedAt = this.now();
      this.isSwitching = false;
      this.set({
        isPlaying: false,
        isWaiting: false,
        error: 'Das lässt sich gerade nicht abspielen.',
      });
      this.save();
      return;
    }
    this.set({ isWaiting: true });
    this.retryTimer = setTimeout(() => {
      const { retries } = this;
      this.load(this.positionSec, true);
      this.retries = retries;
    }, wait);
  }

  private cancelRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  /** `true`, wenn der Timer gerade ausgelöst hat. */
  private checkSleep(): boolean {
    const { sleep, rate } = this.state;
    if (!sleep) return false;
    const leftSec =
      sleep.kind === 'time'
        ? (sleep.until - this.now()) / 1000
        : (sleep.endSec - this.positionSec) / rate;
    if (leftSec <= 0) {
      this.set({ sleep: null });
      this.pause();
      this.applyVolume();
      return true;
    }
    if (leftSec < FADE_SEC) this.applyVolume(leftSec / FADE_SEC);
    return false;
  }

  /** Wer weiterspringt, will das neue Kapitel zu Ende hören. */
  private followSleepingChapter(): void {
    const { sleep } = this.state;
    const chapter = this.chapter;
    if (
      sleep?.kind === 'chapter' &&
      chapter &&
      chapter.endSec !== sleep.endSec
    ) {
      this.set({ sleep: { kind: 'chapter', endSec: chapter.endSec } });
    }
  }

  private applyVolume(factor = 1): void {
    if (this.audio) this.audio.volume = this.volume * factor;
  }

  private async followOtherDevice(item: SpokenItem): Promise<void> {
    const progress = await this.options.fetchProgress(item).catch(() => null);
    const isSame = this.state.item === item && this.state.isPlaying;
    if (!progress || !isSame || progress.isFinished) return;
    const isNewer = Date.parse(progress.updatedAt) > this.savedAt + 5000;
    if (isNewer && Math.abs(progress.positionSec - this.positionSec) > 20) {
      this.moveTo(progress.positionSec);
    }
  }

  private showChapter(): void {
    const index = this.chapter?.index ?? -1;
    if (index === this.shownChapter) return;
    this.shownChapter = index;
    this.syncMediaSession(true);
  }

  private syncMediaSession(isNew = false): void {
    const { item, isPlaying } = this.state;
    if (
      typeof navigator === 'undefined' ||
      !('mediaSession' in navigator) ||
      currentTurn() !== 'spoken' ||
      !item
    ) {
      return;
    }
    const session = navigator.mediaSession;
    session.playbackState = isPlaying ? 'playing' : 'paused';
    if (!isNew) return;
    const chapter = this.chapter?.title;
    const artwork = this.options.getArtwork(item);
    if (typeof MediaMetadata !== 'undefined') {
      const [title, artist] =
        item.kind === 'book'
          ? [item.book.title, item.book.author ?? 'Hörbuch']
          : [item.episode.title, item.episode.podcastTitle];
      session.metadata = new MediaMetadata({
        title: chapter ? `${chapter} · ${title}` : title,
        artist,
        album: 'Kopfkino',
        artwork: artwork
          ? [
              {
                src: new URL(artwork, window.location.origin).href,
                sizes: '512x512',
              },
            ]
          : [],
      });
    }
    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ['play', () => this.play()],
      ['pause', () => this.pause()],
      ['stop', () => this.pause()],
      ['seekbackward', (event) => this.skip(-(event.seekOffset ?? SKIP_SEC))],
      ['seekforward', (event) => this.skip(event.seekOffset ?? SKIP_SEC)],
      ['seekto', (event) => this.seek(event.seekTime ?? this.positionSec)],
      // Sonst zeigen iPhones Titeltasten statt der Sprünge.
      ['previoustrack', null],
      ['nexttrack', null],
    ];
    for (const [action, handler] of handlers) {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // Ältere Browser kennen nicht jede Taste.
      }
    }
  }

  private syncPositionState(): void {
    if (
      typeof navigator === 'undefined' ||
      !('mediaSession' in navigator) ||
      typeof navigator.mediaSession.setPositionState !== 'function' ||
      currentTurn() !== 'spoken' ||
      this.state.durationSec <= 0
    ) {
      return;
    }
    try {
      navigator.mediaSession.setPositionState({
        duration: this.state.durationSec,
        playbackRate: this.state.rate,
        position: Math.min(this.positionSec, this.state.durationSec),
      });
    } catch {
      // Beim Wechsel passt es für einen Moment nicht zusammen.
    }
  }
}
