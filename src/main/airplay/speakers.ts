import type { SpeakerView } from '../../shared/state.js';
import { DesktopError } from '../errors.js';
import { openAirPlay2 } from './airplay2.js';
import { mergeService, type SpeakerDevice } from './devices.js';
import type { TrackInfo } from './dmap.js';
import { browse } from './mdns.js';
import { openRaop } from './raop.js';
import type { Artwork, SpeakerSession, SpeakerTarget } from './session.js';
import { AirPlayStream } from './stream.js';

const DEFAULT_VOLUME = 0.4;
const RETRIES = 3;
const RETRY_AFTER_MS = 2500;

export interface RememberedSpeaker {
  volume: number;
  /** Verschlüsselt mit dem Windows-Konto. */
  sealedPassword: string | null;
}

export interface SpeakerMemory {
  read: (id: string) => RememberedSpeaker | null;
  write: (id: string, entry: RememberedSpeaker) => void;
  seal: (secret: string) => string | null;
  unseal: (sealed: string) => string | null;
}

interface Speaker {
  device: SpeakerDevice;
  status: SpeakerView['status'];
  problem: string | null;
  asksPassword: boolean;
  volume: number;
  password: string | null;
  session: SpeakerSession | null;
  /** Zählt hoch, damit ein überholter Verbindungsversuch nichts mehr ändert. */
  attempt: number;
}

/** Alle AirPlay-Lautsprecher im Heimnetz und der Ton zu ihnen. */
export class Speakers {
  private readonly speakers = new Map<string, Speaker>();
  private readonly devices = new Map<string, SpeakerDevice>();
  private readonly stream = new AirPlayStream();
  private searching: Promise<void> | null = null;
  private track: TrackInfo | null = null;
  private artwork: Artwork | null = null;

  constructor(
    private readonly memory: SpeakerMemory,
    private readonly onChange: () => void,
    private readonly find: typeof browse = browse,
  ) {}

  get isActive(): boolean {
    return [...this.speakers.values()].some(
      ({ status }) => status === 'connecting' || status === 'playing',
    );
  }

  get isSearching(): boolean {
    return this.searching !== null;
  }

  views(): SpeakerView[] {
    return [...this.speakers.values()]
      .map(({ device, status, problem, volume, asksPassword }) => ({
        id: device.id,
        name: device.name,
        look: device.look,
        status,
        problem,
        volume,
        asksPassword,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }

  search(): Promise<void> {
    this.searching ??= this.find((record) => {
      const device = mergeService(this.devices, record);
      if (!device) return;
      // Ohne passenden Weg wäre das Gerät nur eine Enttäuschung.
      if (!device.raop && !device.airplay2) return;
      const known = this.speakers.get(device.id);
      if (known) {
        known.device = device;
      } else {
        const saved = this.memory.read(device.id);
        this.speakers.set(device.id, {
          device,
          status: 'off',
          problem: null,
          asksPassword: false,
          volume: saved?.volume ?? DEFAULT_VOLUME,
          password: saved?.sealedPassword
            ? this.memory.unseal(saved.sealedPassword)
            : null,
          session: null,
          attempt: 0,
        });
      }
      this.onChange();
    })
      .catch(() => undefined)
      .then(() => {
        this.searching = null;
        this.onChange();
      });
    this.onChange();
    return this.searching;
  }

  async turnOn(id: string, password?: string): Promise<void> {
    const speaker = this.get(id);
    if (password !== undefined) {
      speaker.password = password;
      speaker.asksPassword = false;
    }
    if (speaker.status === 'connecting' || speaker.status === 'playing') return;
    if (speaker.device.needsPassword && speaker.password === null) {
      speaker.asksPassword = true;
      this.onChange();
      return;
    }
    await this.connect(speaker, 0);
  }

  async turnOff(id: string): Promise<void> {
    const speaker = this.get(id);
    speaker.attempt += 1;
    speaker.status = 'off';
    speaker.problem = null;
    speaker.asksPassword = false;
    const { session } = speaker;
    speaker.session = null;
    this.onChange();
    if (!session) return;
    this.stream.remove(session);
    await session.close();
  }

  async turnAllOff(): Promise<void> {
    await Promise.all([...this.speakers.keys()].map((id) => this.turnOff(id)));
  }

  async setVolume(id: string, volume: number): Promise<void> {
    const speaker = this.get(id);
    speaker.volume = Math.min(1, Math.max(0, volume));
    this.remember(speaker);
    this.onChange();
    await speaker.session?.setVolume(speaker.volume).catch(() => undefined);
  }

  /** Ton der Oberfläche, so wie er sonst aus dem Rechner käme. */
  push(pcm: Buffer): void {
    if (this.isActive) this.stream.push(pcm);
  }

  /** Pause, Sprung oder anderer Titel: Der Vorrat soll verstummen. */
  cut(): void {
    if (this.isActive) this.stream.flush();
  }

  describe(track: TrackInfo | null): void {
    this.track = track;
    this.artwork = null;
    this.tellAll();
  }

  setArtwork(artwork: Artwork): void {
    this.artwork = artwork;
    this.tellAll();
  }

  private tellAll(): void {
    for (const { session } of this.speakers.values()) {
      if (session) this.tell(session);
    }
  }

  private tell(session: SpeakerSession): void {
    if (!this.track) return;
    void session.describe(this.track, this.artwork, this.stream.next.timestamp);
  }

  private get(id: string): Speaker {
    const speaker = this.speakers.get(id);
    if (speaker) return speaker;
    throw new DesktopError(
      'SPEAKER_UNKNOWN',
      'Dieser Lautsprecher ist nicht mehr da. Such noch einmal.',
      404,
    );
  }

  private remember(speaker: Speaker): void {
    this.memory.write(speaker.device.id, {
      volume: speaker.volume,
      sealedPassword:
        speaker.password === null ? null : this.memory.seal(speaker.password),
    });
  }

  private async connect(speaker: Speaker, retry: number): Promise<void> {
    speaker.attempt += 1;
    const { attempt } = speaker;
    speaker.status = 'connecting';
    speaker.problem = null;
    this.onChange();
    try {
      const session = await this.open(speaker, () => {
        this.lost(speaker, attempt);
      });
      if (speaker.attempt !== attempt) {
        await session.close();
        return;
      }
      speaker.session = session;
      speaker.status = 'playing';
      this.stream.add(session);
      this.tell(session);
      this.remember(speaker);
      this.onChange();
    } catch (error) {
      if (speaker.attempt !== attempt) return;
      const code = error instanceof DesktopError ? error.code : '';
      if (retry > 0 && retry < RETRIES && code === 'SPEAKER_GONE') {
        this.retryLater(speaker, attempt, retry + 1);
        return;
      }
      speaker.status = 'failed';
      speaker.problem =
        error instanceof DesktopError
          ? error.message
          : 'Das hat nicht geklappt.';
      if (code === 'SPEAKER_PASSWORD') {
        speaker.asksPassword = true;
        speaker.password = null;
      }
      this.onChange();
    }
  }

  /** Bevorzugt AirPlay 2; klappt das nicht, geht es oft auf dem alten Weg. */
  private async open(
    { device, password, volume }: Speaker,
    onClose: () => void,
  ): Promise<SpeakerSession> {
    const target: Omit<SpeakerTarget, 'port'> = {
      host: device.address,
      password,
      volume,
      start: this.stream.next,
      onClose,
    };
    let failure: unknown = null;
    if (device.airplay2) {
      try {
        return await openAirPlay2({ ...target, port: device.airplay2.port });
      } catch (error) {
        console.warn('AirPlay 2 geht nicht:', device.name, error);
        failure = error;
      }
    }
    if (device.raop) {
      try {
        return await openRaop({
          ...target,
          port: device.raop.port,
          needsAuthSetup: device.raop.needsAuthSetup,
        });
      } catch (error) {
        const isPassword =
          error instanceof DesktopError && error.code === 'SPEAKER_PASSWORD';
        if (!failure || isPassword) failure = error;
      }
    }
    throw failure;
  }

  private lost(speaker: Speaker, attempt: number): void {
    if (speaker.attempt !== attempt) return;
    if (speaker.session) this.stream.remove(speaker.session);
    speaker.session = null;
    this.retryLater(speaker, attempt, 1);
  }

  private retryLater(speaker: Speaker, attempt: number, retry: number): void {
    speaker.status = 'connecting';
    this.onChange();
    setTimeout(() => {
      if (speaker.attempt === attempt) void this.connect(speaker, retry);
    }, RETRY_AFTER_MS).unref();
  }
}
