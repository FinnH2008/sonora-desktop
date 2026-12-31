import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  net,
  Notification,
  powerMonitor,
  powerSaveBlocker,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
  Tray,
  utilityProcess,
} from 'electron';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { type PlayerReport, SILENCE } from '../shared/state.js';
import { type AiSources, AI_SOURCES } from './ai/sources.js';
import type { BurnerMessage, LaunchBurner } from './burning/burner.js';
import { Desktop, type Host } from './desktop.js';
import { nameDevice } from './device-name.js';
import { DesktopError } from './errors.js';
import type { LaunchEngine } from './local-engine.js';
import { serveStatic } from './static-files.js';
import { SettingsStore } from './settings.js';
import {
  installUpdate,
  type InstallKind,
  removeOldPortable,
  UPDATE_FEED,
  Updater,
} from './updater.js';
import { closeWhenUnread, twoLanes } from './web-fetch.js';

const SCHEME = 'sonora';
const ORIGIN = `${SCHEME}://app`;
const TITLE_BAR_HEIGHT = 40;
const APP_ID = 'de.sonora.desktop';
const MINI_SIZE = { width: 248, height: 316 };
const PORTABLE_FILE = process.env.PORTABLE_EXECUTABLE_FILE ?? null;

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
let player: PlayerReport = SILENCE;
let mini: BrowserWindow | null = null;
let updater: Updater | null = null;
/** Nach „Jetzt einspielen“ startet die App neu, nach „Beenden“ nicht. */
let restartAfterUpdate = false;
let isWindowsEnding = false;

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
      {
        label: 'Kleiner Plattenspieler',
        type: 'checkbox',
        checked: mini !== null,
        click: toggleMini,
      },
      { label: 'Sonora öffnen', click: openMain },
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

const SAFE_PAGE: Electron.WebPreferences = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  backgroundThrottling: false,
  spellcheck: false,
};

/** Kein Fenster verlässt die App; Adressen von außen öffnet der Browser. */
function stayInside({ webContents }: BrowserWindow): void {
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
}

/** Unten rechts, oder dort, wo er zuletzt stand, falls es den Platz noch gibt. */
function miniPosition(store: SettingsStore): { x: number; y: number } {
  const saved = store.current.miniPosition;
  const isVisible =
    saved &&
    screen.getAllDisplays().some(({ workArea: area }) => {
      const x = saved.x + MINI_SIZE.width / 2;
      const y = saved.y + MINI_SIZE.height / 2;
      return (
        x > area.x &&
        x < area.x + area.width &&
        y > area.y &&
        y < area.y + area.height
      );
    });
  if (isVisible) return saved;
  const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
  return {
    x: x + width - MINI_SIZE.width - 24,
    y: y + height - MINI_SIZE.height - 24,
  };
}

let settings: SettingsStore | null = null;

/** Das große Fenster schrumpft zum Plattenspieler auf dem Schreibtisch. */
function toggleMini(): void {
  if (mini) {
    openMain();
    return;
  }
  if (!settings) return;
  const store = settings;
  const created = new BrowserWindow({
    ...MINI_SIZE,
    ...miniPosition(store),
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    title: 'Sonora',
    icon: iconPath,
    webPreferences: SAFE_PAGE,
  });
  mini = created;
  created.removeMenu();
  stayInside(created);
  created.on('close', () => {
    const { x, y } = created.getBounds();
    store.update({ miniPosition: { x, y } });
  });
  created.on('closed', () => {
    mini = null;
    if (!quitting) showWindow();
    updateControls();
  });
  created.once('ready-to-show', () => {
    created.show();
    window?.hide();
  });
  void created.loadURL(`${ORIGIN}/mini.html`);
  updateControls();
}

function openMain(): void {
  // Beim Schließen des kleinen kommt das große Fenster von selbst zurück.
  if (mini) mini.close();
  else showWindow();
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
    webPreferences: SAFE_PAGE,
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
    // Eine halbe CD wäre verloren: Dann verschwindet nur das Fenster.
    const stays = store.current.closeToTray || desktop?.isBurning;
    if (quitting || !stays || !tray) return;
    event.preventDefault();
    created.hide();
  });
  created.on('closed', () => {
    window = null;
    mini?.destroy();
  });
  const reportVisible = () => {
    desktop?.setVisible(created.isVisible() && !created.isMinimized());
  };
  created.on('show', reportVisible);
  created.on('hide', reportVisible);
  created.on('minimize', reportVisible);
  created.on('restore', reportVisible);
  // Fährt Windows herunter, bliebe ein begonnenes Update halb liegen.
  created.on('session-end', () => {
    isWindowsEnding = true;
  });
  // Mit „--hidden“ startet Windows die App beim Anmelden im Infobereich.
  created.once('ready-to-show', () => {
    if (!process.argv.includes('--hidden')) created.show();
    reportVisible();
    updateThumbar();
  });

  stayInside(created);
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

/** Der Helfer, über den Windows CDs brennt. Tests stellen ihren eigenen ein. */
const burnerFile =
  process.env.SONORA_BURNER ??
  (process.platform === 'win32'
    ? path.join(
        app.isPackaged
          ? process.resourcesPath
          : path.join(import.meta.dirname, '../../build'),
        'burner/sonora-brenner.exe',
      )
    : null);

function launchBurnerFrom(file: string): LaunchBurner {
  const isScript = file.endsWith('.mjs');
  return (onMessage, onExit) => {
    const child = spawn(
      isScript ? process.execPath : file,
      isScript ? [file] : [],
      {
        env: { ...process.env, ...(isScript && { ELECTRON_RUN_AS_NODE: '1' }) },
        stdio: ['pipe', 'pipe', 'inherit'],
        windowsHide: true,
      },
    );
    let isGone = false;
    const leave = () => {
      if (!isGone) onExit();
      isGone = true;
    };
    child.on('error', leave);
    child.on('exit', leave);
    child.stdin.on('error', () => undefined);
    createInterface({ input: child.stdout }).on('line', (line) => {
      onMessage(JSON.parse(line) as BurnerMessage);
    });
    return {
      send: (order) => {
        child.stdin.write(`${JSON.stringify(order)}\n`);
      },
      end: () => {
        child.stdin.end();
      },
    };
  };
}

/**
 * Die Engine für die KI auf diesem Rechner. Tests bringen eine eigene mit und
 * nennen in derselben Datei, wo die Modelle liegen.
 */
const aiTestFile = process.env.SONORA_AI_TEST ?? null;

function readAiTest(file: string): { engine: string; sources: AiSources } {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as {
    engine: string;
    sources: AiSources;
  };
}

/** Nach einem Absturz der App hält sonst niemand das Modell an. */
function stopForgottenLlama(pidFile: string): void {
  let pid: string;
  try {
    pid = fs.readFileSync(pidFile, 'utf8');
    fs.rmSync(pidFile);
  } catch {
    return;
  }
  if (process.platform !== 'win32' || !/^\d+$/.test(pid)) return;
  spawnSync(
    'taskkill',
    ['/F', '/PID', pid, '/FI', 'IMAGENAME eq llama-server.exe'],
    { windowsHide: true, stdio: 'ignore' },
  );
}

function prepareAi(directory: string): Host['ai'] {
  if (!aiTestFile && process.platform !== 'win32') return null;
  const test = aiTestFile ? readAiTest(aiTestFile) : null;
  const pidFile = path.join(directory, 'llama.pid');
  stopForgottenLlama(pidFile);
  return {
    sources: test?.sources ?? AI_SOURCES,
    hasOwnEngine: test !== null,
    runtime: app.isPackaged
      ? path.join(process.resourcesPath, 'vcruntime')
      : null,
    memoryBytes: test ? 16 * 2 ** 30 : os.totalmem(),
    launch: (program) => (args, key, onExit) => {
      const child = program
        ? spawn(program, args, {
            cwd: path.dirname(program),
            env: { ...process.env, LLAMA_API_KEY: key },
            stdio: 'ignore',
            windowsHide: true,
          })
        : spawn(process.execPath, [test?.engine ?? '', ...args], {
            env: {
              ...process.env,
              LLAMA_API_KEY: key,
              ELECTRON_RUN_AS_NODE: '1',
            },
            stdio: 'ignore',
          });
      child.on('error', onExit);
      child.on('exit', onExit);
      if (child.pid !== undefined) {
        fs.writeFileSync(pidFile, String(child.pid));
        try {
          // Die Musik geht vor.
          os.setPriority(
            child.pid,
            os.constants.priority.PRIORITY_BELOW_NORMAL,
          );
        } catch {
          // Dann eben gleichberechtigt.
        }
      }
      return {
        kill: () => {
          child.kill();
        },
      };
    },
  };
}

/** Zeichnet die Hülle in einem Fenster, das niemand sieht, und druckt es. */
async function printSleeve(
  discId: string,
  target: 'printer' | 'pdf',
): Promise<void> {
  const page = new BrowserWindow({ show: false, webPreferences: SAFE_PAGE });
  stayInside(page);
  try {
    const { webContents } = page;
    // Die Seite nennt sich so, sobald alle Bilder da sind.
    const isReady = new Promise<void>((resolve, reject) => {
      webContents.on('page-title-updated', (_event, title) => {
        if (title === 'Druckbereit') resolve();
      });
      setTimeout(() => {
        reject(
          new DesktopError('PRINT', 'Die Hülle ließ sich nicht zeichnen.'),
        );
      }, 20_000);
    });
    await Promise.all([
      page.loadURL(`${ORIGIN}/print.html?cd=${encodeURIComponent(discId)}`),
      isReady,
    ]);
    if (target === 'printer') {
      await new Promise<void>((resolve, reject) => {
        webContents.print(
          {
            printBackground: true,
            pageSize: 'A4',
            margins: { marginType: 'none' },
          },
          (isDone, reason) => {
            if (isDone || /cancel/i.test(reason)) resolve();
            else {
              reject(new DesktopError('PRINT', 'Der Drucker antwortet nicht.'));
            }
          },
        );
      });
      return;
    }
    const options: Electron.SaveDialogOptions = {
      title: 'Hülle als PDF sichern',
      defaultPath: path.join(app.getPath('documents'), 'CD-Hülle.pdf'),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    };
    // Tests können keinen Dialog bedienen und nennen den Ort vorher.
    const file =
      process.env.SONORA_PDF ??
      (window
        ? await dialog.showSaveDialog(window, options)
        : await dialog.showSaveDialog(options)
      ).filePath;
    if (!file) return;
    const pdf = await webContents.printToPDF({
      preferCSSPageSize: true,
      printBackground: true,
    });
    await fs.promises.writeFile(file, pdf);
    if (!process.env.SONORA_PDF) shell.showItemInFolder(file);
  } finally {
    page.destroy();
  }
}

/** Solange gebrannt wird, darf der Rechner nicht einschlafen. */
let awake: number | null = null;
function keepAwake(isNeeded: boolean): void {
  if (isNeeded === (awake !== null)) return;
  if (awake === null) {
    awake = powerSaveBlocker.start('prevent-app-suspension');
  } else {
    powerSaveBlocker.stop(awake);
    awake = null;
  }
}

const installKind: InstallKind = PORTABLE_FILE ? 'portable' : 'setup';

const webFetch = closeWhenUnread(
  twoLanes(
    (url, init) => net.fetch(url, init),
    (url, init) => session.fromPartition('ton').fetch(url, init),
  ),
);

function startUpdater(directory: string, store: SettingsStore): void {
  // Tests stellen hier ihre eigene Adresse ein.
  const feed = process.env.SONORA_UPDATE_FEED;
  if (!feed && (!app.isPackaged || process.platform !== 'win32')) return;
  if (PORTABLE_FILE) removeOldPortable(PORTABLE_FILE);
  updater = new Updater({
    version: app.getVersion(),
    kind: installKind,
    directory: path.join(directory, 'updates'),
    feed: feed ?? UPDATE_FEED,
    fetch: webFetch,
    isAutomatic: () => store.current.autoUpdate,
    showForMs: 900,
    onChange: () => {
      desktop?.refresh();
    },
  });
  updater.start();
}

/** Als Letztes vor dem Ende: Was geladen ist, wird eingespielt. */
function installOnExit(): void {
  const file = updater?.readyFile;
  updater?.close();
  if (!file || !settings || isWindowsEnding) return;
  if (!restartAfterUpdate && !settings.current.autoUpdate) return;
  try {
    installUpdate({
      kind: installKind,
      file,
      portableFile: PORTABLE_FILE,
      restart: restartAfterUpdate,
      launch: (program, args) => {
        app.releaseSingleInstanceLock();
        spawn(program, args, { detached: true, stdio: 'ignore' }).unref();
      },
    });
  } catch (error) {
    console.error('Das Update ließ sich nicht einspielen:', error);
  }
}

function start(): void {
  const directory = app.getPath('userData');
  const store = new SettingsStore(path.join(directory, 'settings.json'));
  settings = store;
  startUpdater(directory, store);
  const active = new Desktop(directory, store, {
    version: app.getVersion(),
    userName: os.userInfo().username,
    deviceName: nameDevice(os.hostname(), os.userInfo().username),
    pickFolder: async (purpose) => {
      const options: Electron.OpenDialogOptions = {
        title:
          purpose === 'music'
            ? 'Musikordner wählen'
            : 'Ordner für Hörbücher wählen',
        defaultPath: app.getPath('music'),
        properties: ['openDirectory'],
      };
      const { filePaths } = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options);
      return filePaths[0] ?? null;
    },
    musicDirectory: app.getPath('music'),
    lookup: {
      musicBrainz: process.env.SONORA_MUSICBRAINZ ?? 'https://musicbrainz.org',
      coverArt: process.env.SONORA_COVERART ?? 'https://coverartarchive.org',
    },
    launchEngine,
    launchBurner: burnerFile ? launchBurnerFrom(burnerFile) : null,
    ai: prepareAi(directory),
    ffmpeg: app.isPackaged
      ? path.join(process.resourcesPath, 'ffmpeg/ffmpeg')
      : 'ffmpeg',
    printSleeve,
    onDisc: (title, isLast) => {
      if (window?.isFocused()) return;
      const note = new Notification({
        title: 'Deine CD ist fertig',
        body: isLast
          ? `„${title}“ steht jetzt in deinem Regal.`
          : `„${title}“ ist gebrannt. Leg den nächsten Rohling ein.`,
      });
      note.on('click', openMain);
      note.show();
    },
    fetch: webFetch,
    update: updater && {
      get state() {
        return updater?.state ?? null;
      },
      look: () => {
        void updater?.look();
      },
      install: () => {
        if (!updater?.readyFile) return;
        restartAfterUpdate = true;
        app.quit();
      },
    },
    toggleMini,
    showMain: openMain,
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
      const { job } = state.burner;
      keepAwake(job !== null && !['done', 'failed'].includes(job.phase));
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
  tray.on('click', openMain);
  window = createWindow(store);
  updateControls();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', openMain);
  app.on('before-quit', (event) => {
    if (desktop?.isBurning && !isWindowsEnding) {
      const choice = dialog.showMessageBoxSync({
        type: 'warning',
        title: 'Sonora',
        message: 'Gerade wird eine CD gebrannt.',
        detail: 'Wenn du jetzt beendest, ist sie nicht mehr zu gebrauchen.',
        buttons: ['Weiter brennen', 'Trotzdem beenden'],
        defaultId: 0,
        cancelId: 0,
      });
      if (choice === 0) {
        event.preventDefault();
        quitting = false;
        return;
      }
    }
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
      installOnExit();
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
