import fs from 'node:fs';
import type { DesktopSettings } from '../shared/state.js';
import type { AiChoice } from './ai/own-ai.js';
import type { RememberedSpeaker } from './airplay/speakers.js';

export interface RememberedServer {
  origin: string;
  name: string;
  user: { id: string; name: string } | null;
  sealedToken: string | null;
}

export interface StoredSettings extends DesktopSettings {
  /** `local`: ohne Server, mit Musikordnern dieses Rechners. */
  mode: 'server' | 'local';
  folders: string[];
  server: { origin: string; name: string } | null;
  /** Verschlüsselt mit dem Windows-Konto, nie im Klartext. */
  sealedToken: string | null;
  user: { id: string; name: string } | null;
  /** Frühere Server samt Anmeldung, der letzte zuerst. */
  knownServers: RememberedServer[];
  offlineChosen: boolean;
  /** Lautstärke und Passwort je Lautsprecher. */
  speakers: Record<string, RememberedSpeaker>;
  /** Wo die KI läuft und welches Modell hier dafür da ist. */
  ai: AiChoice;
  /** Wo der kleine Plattenspieler zuletzt stand. */
  miniPosition: { x: number; y: number } | null;
  bounds: {
    x?: number;
    y?: number;
    width: number;
    height: number;
    maximized: boolean;
  };
}

const DEFAULTS: StoredSettings = {
  mode: 'server',
  folders: [],
  server: null,
  sealedToken: null,
  user: null,
  knownServers: [],
  offlineChosen: false,
  speakers: {},
  quality: 'original',
  closeToTray: true,
  autostart: false,
  autoUpdate: true,
  ai: { place: 'server', model: 'gemma-e2b', loading: null },
  miniPosition: null,
  bounds: { width: 1320, height: 860, maximized: false },
};

/** Einstellungen in einer JSON-Datei, immer ganz oder gar nicht geschrieben. */
export class SettingsStore {
  private data: StoredSettings;

  constructor(private readonly file: string) {
    let stored: Partial<StoredSettings> = {};
    try {
      stored = JSON.parse(
        fs.readFileSync(file, 'utf8'),
      ) as Partial<StoredSettings>;
    } catch {
      // Erster Start oder beschädigte Datei: mit den Vorgaben beginnen.
    }
    this.data = { ...DEFAULTS, ...stored };
  }

  get current(): Readonly<StoredSettings> {
    return this.data;
  }

  update(patch: Partial<StoredSettings>): void {
    this.data = { ...this.data, ...patch };
    const temporary = `${this.file}.neu`;
    fs.writeFileSync(temporary, JSON.stringify(this.data, null, 2));
    fs.renameSync(temporary, this.file);
  }
}
