/** Was die App selbst über sich weiß; Rahmen und Hauptprozess teilen es. */

import type { UpnpRendererProfile } from '@sonora/core';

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
  connection: Connection;
  userName: string | null;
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
}

export type PlayerCommand = 'toggle' | 'next' | 'previous';

export interface PlayerReport {
  title: string | null;
  artist: string | null;
  album: string | null;
  /** Adresse des Covers innerhalb der App. */
  cover: string | null;
  playing: boolean;
}

export type DesktopEvent =
  | { type: 'state'; state: DesktopState }
  /** Titel, wie der Server sie beschreibt; nur die Oberfläche liest sie. */
  | { type: 'play'; tracks: unknown[] }
  | { type: 'player'; command: PlayerCommand };

export interface FoundServer {
  origin: string;
  name: string;
}
