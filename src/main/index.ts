import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  net,
  powerMonitor,
  protocol,
  safeStorage,
  session,
  shell,
  Tray,
  utilityProcess,
} from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PlayerReport } from '../shared/state.js';
import { Desktop } from './desktop.js';
import type { LaunchEngine } from './local-engine.js';
import { serveStatic } from './static-files.js';
import { SettingsStore } from './settings.js';
import { closeWhenUnread, twoLanes } from './web-fetch.js';

const SCHEME = 'sonora';
const ORIGIN = `${SCHEME}://app`;
const TITLE_BAR_HEIGHT = 40;
const APP_ID = 'de.sonora.desktop';

const THEMES = {
  dark: { color: '#0b0b0d', symbolColor: '#f4f2ee' },
  light: { color: '#f7f6f3', symbolColor: '#1c1b19' },
} as const;

// Tests und tragbare Fassungen legen ihre Daten woanders ab.
const dataOverride =
  process.env.SONORA_DATA_DIR ??
  (process.env.PORTABLE_EXECUTABLE_DIR
    ? path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'Sonora-Daten')
    : undefined);
if (dataOverride) {
  fs.mkdirSync(dataOverride, { recursive: true });
  app.setPath('userData', dataOverride);
}

app.setAppUserModelId(APP_ID);
// Die Musik läuft weiter, auch wenn das Fenster im Infobereich steckt.
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
// Keine Anrufe bei Google im Hintergrund.
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      codeCache: true,
    },
  },
]);

const rendererDir = path.join(import.meta.dirname, '../renderer');
const assetDir = path.join(import.meta.dirname, '../../assets');
const iconPath = path.join(rendererDir, 'icon-512.png');

let window: BrowserWindow | null = null;
let tray: Tray | null = null;
let desktop: Desktop | null = null;
let quitting = false;
let player: PlayerReport = {
  title: null,
  artist: null,
  album: null,
  cover: null,
  playing: false,
};

function showWindow(): void {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function glyph(name: string): Electron.NativeImage {
  return nativeImage.createFromPath(path.join(assetDir, `${name}.png`));
}

/** Menü im Infobereich und die drei Knöpfe an der Vorschau der Taskleiste. */
function updateControls(): void {
  if (!desktop) return;
  const active = desktop;
  const isIdle = player.title === null;
  const label = player.title
    ? [player.title, player.artist].filter(Boolean).join(' – ')
    : 'Sonora';
  tray?.setToolTip(label.slice(0, 120));
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      { label: label.slice(0, 60), enabled: false },
      { type: 'separator' },
      {
        label: player.playing ? 'Pause' : 'Abspielen',
        enabled: !isIdle,
        click: () => {
          active.sendCommand('toggle');
        },
      },
      {
        label: 'Nächster Titel',
        enabled: !isIdle,
        click: () => {
          active.sendCommand('next');
        },
      },
      {
        label: 'Voriger Titel',
        enabled: !isIdle,
        click: () => {
          active.sendCommand('previous');
        },
      },
      { type: 'separator' },
      {
        label: 'Offline-Modus',
        type: 'checkbox',
        checked: active.link.connection === 'chosen',
        click: (item) => {
          active.setOfflineChosen(item.checked);
        },
      },
      { label: 'Sonora öffnen', click: showWindow },
      {
        label: 'Beenden',
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
}

function updateThumbar(): void {
  if (process.platform !== 'win32' || !window || !desktop) return;
  const active = desktop;
  const flags: ('enabled' | 'disabled')[] = [
    player.title === null ? 'disabled' : 'enabled',
  ];
  window.setThumbarButtons([
    {
      tooltip: 'Voriger Titel',
      icon: glyph('previous'),
      flags,
      click: () => {
        active.sendCommand('previous');
      },
    },
    {
      tooltip: player.playing ? 'Pause' : 'Abspielen',
      icon: glyph(player.playing ? 'pause' : 'play'),
      flags,
      click: () => {
        active.sendCommand('toggle');
      },
    },
    {
      tooltip: 'Nächster Titel',
      icon: glyph('next'),
      flags,
      click: () => {
        active.sendCommand('next');
      },
    },
  ]);
}

function openOutside(url: string): void {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
}

function createWindow(store: SettingsStore): BrowserWindow {
  const { bounds } = store.current;
  const created = new BrowserWindow({
    ...bounds,
    minWidth: 420,
    minHeight: 560,
    show: false,
    title: 'Sonora',
    icon: iconPath,
    backgroundColor: THEMES.dark.color,
    titleBarStyle: 'hidden',
    titleBarOverlay: { ...THEMES.dark, height: TITLE_BAR_HEIGHT },
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  if (bounds.maximized) created.maximize();
  created.removeMenu();

  const rememberBounds = () => {
    if (created.isMinimized()) return;
    store.update({
      bounds: {
        ...created.getNormalBounds(),
        maximized: created.isMaximized(),
      },
    });
  };
  created.on('close', (event) => {
    rememberBounds();
    if (quitting || !store.current.closeToTray || !tray) return;
    event.preventDefault();
    created.hide();
  });
  created.on('closed', () => {
    window = null;
  });
  // Mit „--hidden“ startet Windows die App beim Anmelden im Infobereich.
  created.once('ready-to-show', () => {
    if (!process.argv.includes('--hidden')) created.show();
    updateThumbar();
  });

  const { webContents } = created;
  webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  webContents.on('will-frame-navigate', (event) => {
    if (event.url.startsWith(`${ORIGIN}/`)) return;
    event.preventDefault();
    openOutside(event.url);
  });
  webContents.on('render-process-gone', (_event, { reason }) => {
    if (reason !== 'clean-exit') webContents.reload();
  });
  void created.loadURL(`${ORIGIN}/`);
  return created;
}

/** Hier liegt `ffmpeg` für Klanganalyse, Radio und seltene Formate. */
function toolPath(): string {
  const own = path.join(process.resourcesPath, 'ffmpeg');
  return [app.isPackaged ? own : null, process.env.PATH]
    .filter(Boolean)
    .join(path.delimiter);
}

/** Der Sonora-Kern läuft neben dem Fenster, damit nichts ruckelt. */
const launchEngine: LaunchEngine = (options, onMessage, onExit) => {
  const child = utilityProcess.fork(
    path.join(import.meta.dirname, '../engine/index.js'),
    [],
    {
      serviceName: 'Sonora',
      env: { ...process.env, PATH: toolPath() },
    },
  );
  child.on('message', onMessage);
  child.on('exit', onExit);
  child.postMessage({
    type: 'start',
    options: {
      ...options,
      guestPage: path.join(import.meta.dirname, '../guest'),
      migrations: path.join(import.meta.dirname, '../engine/migrations'),
    },
  });
  return {
    post: (message) => {
      child.postMessage(message);
    },
    kill: () => {
      child.kill();
    },
  };
};

function start(): void {
  const directory = app.getPath('userData');
  const store = new SettingsStore(path.join(directory, 'settings.json'));
  const active = new Desktop(directory, store, {
    version: app.getVersion(),
    userName: os.userInfo().username,
    pickFolder: async () => {
      const options: Electron.OpenDialogOptions = {
        title: 'Musikordner wählen',
        defaultPath: app.getPath('music'),
        properties: ['openDirectory'],
      };
      const { filePaths } = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options);
      return filePaths[0] ?? null;
    },
    launchEngine,
    fetch: closeWhenUnread(
      twoLanes(
        (url, init) => net.fetch(url, init),
        (url, init) => session.fromPartition('ton').fetch(url, init),
      ),
    ),
    seal: (secret) =>
      safeStorage.isEncryptionAvailable()
        ? safeStorage.encryptString(secret).toString('base64')
        : null,
    unseal: (sealed) => {
      try {
        return safeStorage.decryptString(Buffer.from(sealed, 'base64'));
      } catch {
        // Anderer Rechner oder anderes Windows-Konto: neu anmelden.
        return null;
      }
    },
    applySettings: ({ autostart }) => {
      if (app.isPackaged) {
        app.setLoginItemSettings({
          openAtLogin: autostart,
          args: ['--hidden'],
        });
      }
    },
    onPlayer: (report) => {
      player = report;
      updateControls();
      updateThumbar();
    },
    onTheme: (theme) => {
      if (process.platform !== 'win32') return;
      window?.setTitleBarOverlay({
        ...THEMES[theme],
        height: TITLE_BAR_HEIGHT,
      });
    },
    onState: (state) => {
      const { waiting, paused } = state.transfer;
      const total = state.collections.reduce((sum, c) => sum + c.total, 0);
      const done = state.collections.reduce(
        (sum, c) => sum + c.progress * c.total,
        0,
      );
      window?.setProgressBar(
        waiting > 0 && total > 0 ? done / total : -1,
        paused ? { mode: 'paused' } : { mode: 'normal' },
      );
      updateControls();
    },
  });
  desktop = active;

  protocol.handle(SCHEME, (request) => {
    const { pathname } = new URL(request.url);
    return /^\/(?:api|rest|dlna|__desktop)\/|^\/healthz$/.test(pathname)
      ? active.handle(request)
      : serveStatic(rendererDir, pathname);
  });

  session.defaultSession.setPermissionRequestHandler(
    (_contents, permission, allow, { isMainFrame }) => {
      allow(
        (permission === 'display-capture' && isMainFrame) ||
          [
            'fullscreen',
            'clipboard-sanitized-write',
            'screen-wake-lock',
          ].includes(permission),
      );
    },
  );
  // Für AirPlay nimmt der Rahmen den Ton des eigenen Fensters auf, nie den
  // anderer Programme. Solange das läuft, schweigt der Rechner selbst.
  session.defaultSession.setDisplayMediaRequestHandler((request, answer) => {
    const frame = window?.webContents.mainFrame;
    if (!frame || request.frame?.frameTreeNodeId !== frame.frameTreeNodeId) {
      answer({});
      return;
    }
    answer({ audio: frame, enableLocalEcho: false });
  });
  powerMonitor.on('resume', () => {
    void active.link.probe();
  });

  tray = new Tray(nativeImage.createFromPath(iconPath).resize({ width: 32 }));
  tray.on('click', showWindow);
  window = createWindow(store);
  updateControls();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.on('before-quit', () => {
    quitting = true;
  });
  app.on('window-all-closed', () => {
    app.quit();
  });
  app.on('will-quit', (event) => {
    if (!desktop) return;
    // Erst sauber aufhören, dann gehen. Länger als vier Sekunden wartet niemand.
    event.preventDefault();
    const closing = desktop.close();
    desktop = null;
    const patience = new Promise((resolve) => setTimeout(resolve, 4000));
    void Promise.race([closing, patience]).finally(() => {
      app.exit();
    });
  });
  void app
    .whenReady()
    .then(start)
    .catch((error: unknown) => {
      dialog.showErrorBox(
        'Sonora konnte nicht starten',
        error instanceof Error ? error.message : String(error),
      );
      app.exit(1);
    });
}
