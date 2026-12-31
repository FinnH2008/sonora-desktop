import type { RipView } from './rip.js';
/** Was die App selbst über sich weiß; Rahmen und Hauptprozess teilen es. */

import type { UpnpRendererProfile } from '@sonora/core';
import type { AiState } from './ai.js';
import type { BurnerState, DiscPlan } from './disc.js';

export type CollectionKind = 'album' | 'playlist' | 'favorites' | 'track';

/** `chosen`: Der Mensch hat den Offline-Modus eingeschaltet. */
export type Connection = 'online' | 'lost' | 'chosen';

export type DownloadQuality = 'original' | 'compact';

export interface CollectionView {
  kind: CollectionKind;
  id: string;
  title: string;
  subtitle: string;
  coverId: string | null;
  /** Bei einzelnen Titeln das Album, damit „Öffnen“ ein Ziel hat. */
  albumId: string | null;
  total: number;
  done: number;
  failed: number;
  /** 0 bis 1, angefangene Titel zählen anteilig. */
  progress: number;
  bytes: number;
}

export interface DesktopSettings {
  quality: DownloadQuality;
  closeToTray: boolean;
  autostart: boolean;
  /** Andere Geräte des Kontos dürfen diesen PC als Lautsprecher wählen. */
  asSpeaker: boolean;
  /** Neue Fassungen von selbst laden und beim Beenden einspielen. */
  autoUpdate: boolean;
}

export interface UpdateState {
  /** `current`: nachgesehen, nichts Neues. */
  status: 'idle' | 'checking' | 'current' | 'loading' | 'ready' | 'failed';
  version: string | null;
  /** 0 bis 1, solange geladen wird. */
  progress: number;
  notes: string[];
  problem: string | null;
  /** Wann zuletzt nachgesehen wurde, als Zeitstempel. */
  checkedAt: number | null;
}

/** Ein Server, mit dem diese App schon verbunden war. */
export interface KnownServer {
  origin: string;
  name: string;
  /** `null`: Dort ist gerade niemand angemeldet. */
  userName: string | null;
}

/** Musik von diesem Rechner, ohne Server. */
export interface LocalState {
  folders: {
    path: string;
    name: string;
    /** Laufwerk nicht angeschlossen oder Ordner verschoben. */
    missing: boolean;
    trackCount: number;
  }[];
  scan: {
    running: boolean;
    done: number;
    total: number;
    lastAt: string | null;
  };
  /** Sonora ließ sich auch nach mehreren Versuchen nicht starten. */
  broken: boolean;
}

/** Ein AirPlay-Lautsprecher im Heimnetz. */
export interface SpeakerView {
  id: string;
  name: string;
  /** Welche Zeichnung am besten passt. */
  look: UpnpRendererProfile;
  status: 'off' | 'connecting' | 'playing' | 'failed';
  problem: string | null;
  /** 0 bis 1. */
  volume: number;
  asksPassword: boolean;
}

export interface DesktopState {
  version: string;
  /** `null`, solange die App mit einem Server arbeitet. */
  local: LocalState | null;
  server: { origin: string; name: string } | null;
  /** Frühere Server, der letzte zuerst. */
  knownServers: KnownServer[];
  /** Auf diesem Rechner liegt schon eine eingelesene Mediathek. */
  hasLocalMusic: boolean;
  /** Ist das große Fenster zu sehen? Sonst ruht alle Bewegung darin. */
  visible: boolean;
  /** `null`, wenn sich diese Fassung nicht selbst erneuert. */
  update: UpdateState | null;
  connection: Connection;
  userName: string | null;
  /** So heißt dieser PC auf den anderen Geräten. */
  deviceName: string;
  /** `null`, solange ihn dort niemand wählen kann. */
  speakerOffer: { id: string; name: string } | null;
  collections: CollectionView[];
  transfer: {
    waiting: number;
    paused: boolean;
    /** Der Grund, wenn das Laden von selbst angehalten hat. */
    problem: string | null;
  };
  storage: { usedBytes: number; freeBytes: number | null; trackCount: number };
  /** Änderungen, die der Server noch nicht kennt. */
  unsent: number;
  settings: DesktopSettings;
  speakers: { found: SpeakerView[]; searching: boolean; active: boolean };
  player: PlayerReport;
  burner: BurnerState;
  rip: RipView;
  /** `null`, wo es keine Engine für die KI gibt. */
  ai: AiState | null;
}

export type PlayerCommand = 'toggle' | 'next' | 'previous';

export interface PlayerReport {
  title: string | null;
  artist: string | null;
  album: string | null;
  /** Adresse des Covers innerhalb der App. */
  cover: string | null;
  playing: boolean;
  /** Stand in Sekunden zum Zeitpunkt `at`; `null` bei Radio und Stille. */
  position: number | null;
  duration: number | null;
  at: number;
}

export const SILENCE: PlayerReport = {
  title: null,
  artist: null,
  album: null,
  cover: null,
  playing: false,
  position: null,
  duration: null,
  at: 0,
};

export type DesktopEvent =
  | { type: 'state'; state: DesktopState }
  /** Titel, wie der Server sie beschreibt; nur die Oberfläche liest sie. */
  | { type: 'play'; tracks: unknown[] }
  | { type: 'player'; command: PlayerCommand }
  /** Ein neuer Entwurf für den Brenntisch. */
  | { type: 'burn'; plan: DiscPlan }
  /** Die Oberfläche fragt, wo die KI laufen soll. */
  | { type: 'ai' };

export interface FoundServer {
  origin: string;
  name: string;
}
