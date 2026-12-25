import type { CollectionView, DesktopState, LocalState } from './state.js';

/** Womit der Hauptprozess den Sonora-Kern startet. */
export interface EngineOptions {
  /** Hier liegen Datenbank, Cover und umgewandelte Titel. */
  directory: string;
  userName: string;
  /** Musikordner aus einer früheren Fassung, falls der Kern noch keine hat. */
  folders: string[];
  /** Die Seite, die Party-Gäste auf dem Handy sehen. */
  guestPage: string;
  migrations: string;
}

export interface EngineStatus {
  local: LocalState;
  collections: CollectionView[];
  storage: Pick<DesktopState['storage'], 'usedBytes' | 'trackCount'>;
}

/** Was der Hauptprozess vom Kern verlangen kann. */
export interface EngineCalls {
  addFolder: (path: string) => Promise<void>;
  removeFolder: (path: string) => Promise<void>;
  rescan: () => Promise<void>;
  /** Öffnet Sonora im Heimnetz, für Party-Gäste und Lautsprecher. */
  openHome: () => Promise<void>;
  /** Kann das Fenster diesen Titel nur umgewandelt abspielen? */
  needsConversion: (trackId: string) => Promise<boolean>;
}

export type EngineRequest =
  | { type: 'start'; options: EngineOptions }
  | { type: 'close' }
  | {
      type: 'call';
      id: number;
      name: keyof EngineCalls;
      argument: string | undefined;
    };

export type EngineMessage =
  | { type: 'ready'; origin: string; token: string }
  | { type: 'status'; status: EngineStatus }
  /** Der Kern beendet sich mit Absicht und will gleich wieder starten. */
  | { type: 'restarting' }
  | { type: 'answer'; id: number; value: unknown }
  | { type: 'problem'; id: number; message: string };
