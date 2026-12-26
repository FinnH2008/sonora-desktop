import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net, { type AddressInfo } from 'node:net';
import path from 'node:path';
import { parseEnvConfig } from '@sonora/core';
import {
  generateSessionToken,
  hashPasswordArgon2id,
} from '../../vendor/sonora/server/src/crypto.js';
import {
  type SonoraRuntime,
  startSonora,
} from '../../vendor/sonora/server/src/runtime.js';
import type {
  EngineCalls,
  EngineOptions,
  EngineStatus,
} from '../shared/engine.js';
import { addFolder, isInside } from './folders.js';
import { HomeNetwork } from './home-network.js';
import { describeMusic } from './status.js';

/** Dieselbe Nummer bei jedem Start, damit Lautsprecher die App wiederfinden. */
const FIRST_PORT = 47_600;
const PORTS = 20;
const YEAR_MS = 365 * 24 * 60 * 60_000;
const LOOK_EVERY_MS = 700;
/** Verpackungen, die Chromium nicht öffnet. */
const CONVERTED = new Set([
  'AIFF',
  'ALAC',
  'APE',
  'DFF',
  'DSD',
  'DSF',
  'WAVPACK',
  'WMA',
]);

function isFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => {
      resolve(false);
    });
    probe.listen(port, '127.0.0.1', () => {
      probe.close(() => {
        resolve(true);
      });
    });
  });
}

async function findPort(): Promise<number> {
  for (let port = FIRST_PORT; port < FIRST_PORT + PORTS; port += 1) {
    if (await isFree(port)) return port;
  }
  return 0;
}

/** Ein Konto gibt es nur, weil Sonora eines erwartet. Niemand meldet sich an. */
function signIn({ db, repos }: SonoraRuntime, userName: string): string {
  const owner =
    repos.users.listUsers().find(({ roleName }) => roleName === 'admin') ??
    repos.users.createUser({
      username: userName.trim() || 'Ich',
      passwordHash: hashPasswordArgon2id(randomBytes(32).toString('hex')),
      roleName: 'admin',
    });
  repos.settings.setSetting('setup.locked', true, owner.id);
  const { rawToken, tokenHash } = generateSessionToken();
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(owner.id);
  repos.sessions.createSession({
    userId: owner.id,
    tokenHash,
    expiresAt: new Date(Date.now() + YEAR_MS).toISOString(),
  });
  return rawToken;
}

export interface Engine {
  origin: string;
  token: string;
  calls: EngineCalls;
  close: () => Promise<void>;
}

/** Startet Sonora in der App: derselbe Kern wie auf einem Server. */
export async function startEngine(
  options: EngineOptions,
  onStatus: (status: EngineStatus) => void,
  /** Ein älterer Stand liegt bereit und gilt ab dem nächsten Start. */
  onRestart: () => void,
): Promise<Engine> {
  const { directory } = options;
  fs.mkdirSync(directory, { recursive: true });
  const inside = (name: string) => path.join(directory, name);
  const runtime = await startSonora(
    {
      ...parseEnvConfig({
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        LOG_LEVEL: 'warn',
        ALLOW_INSECURE_LAN_COOKIES: 'true',
        AUTO_CREATE_DEFAULT_LIBRARY: 'false',
        DATABASE_PATH: inside('sonora.db'),
        MEDIA_ROOT: directory,
        // Gibt es nicht: Den Ordner für Hörbücher wählt man in der App.
        AUDIOBOOKS_ROOT: inside('hoerbuecher'),
        COVER_CACHE_DIR: inside('covers'),
        TRANSCODE_CACHE_DIR: inside('umgewandelt'),
        RENDER_CACHE_DIR: inside('gefiltert'),
      }),
      PORT: await findPort(),
    },
    {
      staticDir: options.guestPage,
      migrationsDir: options.migrations,
      restart: onRestart,
    },
  );
  const { app, db, repos } = runtime;
  const { port } = app.server.address() as AddressInfo;
  const token = signIn(runtime, options.userName);
  const home = new HomeNetwork(app);

  const scan = (libraryId: string) => {
    void runtime.scanLibrary(libraryId).catch((error: unknown) => {
      console.warn('Einlesen fehlgeschlagen:', error);
    });
  };
  const scanAll = () => {
    for (const { id } of repos.libraries.listEnabledLibraries()) scan(id);
  };

  if (repos.libraries.listLibraries().length === 0) {
    for (const folder of options.folders) {
      try {
        addFolder(runtime, folder);
      } catch (error) {
        console.warn('Ordner nicht übernommen:', folder, error);
      }
    }
    runtime.librarySync.refresh();
  }
  scanAll();

  // Lautsprecher und Gäste von gestern sollen weiter ankommen.
  const isShared =
    db
      .prepare(
        `SELECT 1 FROM jam_sessions WHERE status = 'active'
         UNION SELECT 1 FROM alarms WHERE is_enabled = 1
         UNION SELECT 1 FROM settings
         WHERE key = 'dlna.enabled' AND value_json = 'true'`,
      )
      .get() !== undefined;
  if (isShared) await home.open();

  let last = '';
  let seenChanges = -1;
  let isLooking = false;
  let isScanning = false;
  const changes = db.prepare<[], { count: number }>(
    'SELECT total_changes() AS count',
  );
  const look = async (force = false): Promise<void> => {
    const count = changes.get()?.count ?? 0;
    if (isLooking || (!force && count === seenChanges)) return;
    isLooking = true;
    seenChanges = count;
    try {
      const status = await describeMusic(runtime);
      isScanning = status.local.scan.running;
      const next = JSON.stringify(status);
      if (next === last) return;
      last = next;
      onStatus(status);
    } finally {
      isLooking = false;
    }
  };
  let tick = 0;
  const timer = setInterval(() => {
    tick += 1;
    // Ein abgezogenes Laufwerk ändert nichts in der Datenbank.
    void look(isScanning || tick % 10 === 0).catch((error: unknown) => {
      console.warn('Stand nicht lesbar:', error);
    });
  }, LOOK_EVERY_MS);
  await look(true);

  return {
    origin: `http://127.0.0.1:${String(port)}`,
    token,
    calls: {
      addFolder: async (folder) => {
        const id = addFolder(runtime, folder);
        runtime.librarySync.refresh();
        scan(id);
        await look(true);
      },
      removeFolder: async (folder) => {
        const library = repos.libraries
          .listLibraries()
          .find(
            ({ rootPath }) =>
              isInside(rootPath, folder) && isInside(folder, rootPath),
          );
        if (library) {
          repos.libraries.deleteLibrary(library.id);
          runtime.librarySync.refresh();
        }
        await look(true);
      },
      rescan: async () => {
        scanAll();
        await look(true);
      },
      openHome: () => home.open(),
      needsConversion: (trackId) =>
        Promise.resolve(
          CONVERTED.has(
            repos.catalog
              .getActiveEnabledTrackById(trackId)
              .container.toUpperCase(),
          ),
        ),
    },
    close: async () => {
      clearInterval(timer);
      home.close();
      await runtime.close();
    },
  };
}
