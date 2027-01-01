/**
 * Startet die echte App und bedient sie wie ein Mensch.
 *
 *   node tests/app.e2e.mjs                          (gebaut mit „pnpm build“)
 *   node tests/app.e2e.mjs release/win-unpacked/Sonora.exe
 */
/* global CustomEvent */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import { runnerImport } from 'vite';
import { offerFakeAi } from './ai/fake-setup.mjs';
import { makeSong, writeAiff, writeSong } from './audio-fixture.ts';
import { FakeSonora } from './fake-sonora.ts';

const root = path.resolve(import.meta.dirname, '..');
const packaged = process.argv[2] ? path.resolve(process.argv[2]) : null;
const shots = path.join(root, 'test-results');
fs.mkdirSync(shots, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sonora-app-'));

/** MusicBrainz im Kleinen: kennt jede CD und nennt ihre Titel. */
const library = http.createServer((request, response) => {
  const toc = new URL(request.url, 'http://x').searchParams.get('toc');
  if (!toc) {
    response.statusCode = 404;
    response.end();
    return;
  }
  const [first, last] = toc.split(' ').map(Number);
  response.setHeader('content-type', 'application/json');
  response.end(
    JSON.stringify({
      releases: [
        {
          id: '11111111-2222-4333-8444-555555555555',
          title: 'Fundstück',
          date: '1999',
          'artist-credit': [{ name: 'Die Probe' }],
          media: [
            {
              tracks: Array.from({ length: last - first + 1 }, (_, index) => ({
                title: `Lied ${index + 1}`,
              })),
            },
          ],
        },
      ],
    }),
  );
});
await new Promise((resolve) => library.listen(0, '127.0.0.1', resolve));
const discs = `http://127.0.0.1:${library.address().port}`;

async function launch(name) {
  const app = await _electron.launch({
    executablePath: packaged ?? createRequire(import.meta.url)('electron'),
    args: [
      ...(process.platform === 'linux'
        ? // Die Scheibe braucht WebGL, und das gibt es hier nur gerechnet.
          ['--no-sandbox', '--enable-unsafe-swiftshader']
        : []),
      // Verdeckte Fenster malt Chromium nicht, und darauf wartet jeder Schritt.
      '--disable-features=CalculateNativeWinOcclusion',
      ...(packaged ? [] : [root]),
    ],
    env: {
      ...process.env,
      SONORA_DATA_DIR: path.join(work, name),
      SONORA_BURNER: path.join(root, 'tests/burner/fake-drive.mjs'),
      SONORA_PDF: path.join(work, 'huelle.pdf'),
      SONORA_AI_TEST: ai.file,
      SONORA_MUSICBRAINZ: discs,
      SONORA_COVERART: discs,
    },
    timeout: 60_000,
  });
  const page = await app.firstWindow();
  // Testrechner haben keine Grafikkarte und malen langsam.
  page.setDefaultTimeout(45_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return {
    app,
    page,
    errors,
    ui: () => page.frameLocator('iframe'),
    call: (route, body) =>
      page.evaluate(
        async ([target, data]) =>
          (
            await fetch(
              `/__desktop/${target}`,
              data ? { method: 'POST', body: JSON.stringify(data) } : {},
            )
          ).json(),
        [route, body],
      ),
    // Bilder sind nur zum Ansehen da und dürfen den Lauf nie scheitern lassen.
    shot: (file) =>
      page
        .screenshot({ path: path.join(shots, `${file}.png`), timeout: 8000 })
        .catch(() => {
          console.log(`  (kein Bild: ${file})`);
        }),
  };
}

/** Der Titel, der wirklich läuft: Die Zeit muss vergehen. */
async function playing(run) {
  const frame = run.page
    .frames()
    .find((item) => item.url().includes('ui.html'));
  await frame.waitForFunction(
    () =>
      [...document.querySelectorAll('audio')].some(
        (audio) => !audio.paused && audio.currentTime > 0.4,
      ),
    undefined,
    // Nicht auf gemalte Bilder warten: Der Ton läuft auch ohne sie.
    { timeout: 45_000, polling: 100 },
  );
  return frame.evaluate(() => navigator.mediaSession.metadata?.title);
}

/** Eine Seite der Oberfläche. */
async function open(name) {
  const frame = run.page.frames().find((item) => item.url().includes('ui.'));
  await frame.evaluate((view) => {
    window.location.hash = `#/${view}`;
  }, name);
}

/** Fragt den Kern so, wie es die Oberfläche tut. */
function askSonora(route) {
  const frame = run.page.frames().find((item) => item.url().includes('ui.'));
  return frame.evaluate(async (target) => (await fetch(target)).json(), route);
}

/** Beim ersten Start führt der Rundgang los und liegt über allem. */
async function endTour() {
  // Die Platte vom Auftakt gibt den Blick frei, sobald die Musik da ist.
  await run.ui().locator('#start').waitFor({ state: 'detached' });
  // Davor die Wahl zwischen „Neu“ und „Klassisch“.
  await run.ui().getByRole('button', { name: 'Diesen nehmen' }).click();
  await run.ui().getByText('Willkommen', { exact: true }).waitFor();
  await run.ui().getByRole('button', { name: 'Beenden' }).click();
  await run
    .ui()
    .getByText('Willkommen', { exact: true })
    .waitFor({ state: 'detached' });
}

/**
 * Beim Schließen wächst die Oberfläche wieder auf volle Größe. Klicks landen
 * erst dann, wo sie sollen.
 */
async function closeSettings() {
  await run.page.getByRole('button', { name: 'Fertig' }).click();
  await untilReady(() =>
    run.page.evaluate(() => {
      const box = document.querySelector('iframe')?.getBoundingClientRect();
      return box !== undefined && Math.abs(box.width - window.innerWidth) < 0.5;
    }),
  );
}

async function untilReady(check) {
  for (let tries = 0; tries < 300; tries += 1) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Es passiert nichts.');
}

/** Der Kern nimmt die erste freie Nummer ab 47600. */
async function engineOrigin() {
  for (let port = 47_600; port < 47_620; port += 1) {
    const origin = `http://127.0.0.1:${String(port)}`;
    const answer = await fetch(`${origin}/healthz`).catch(() => null);
    if (answer?.ok) return origin;
  }
  throw new Error('Der Kern antwortet nicht.');
}

/** Wie viel jeder Prozess seit der letzten Frage gerechnet hat, in Prozent. */
async function measureLoad() {
  const metrics = await run?.app
    .evaluate(({ app }) =>
      app.getAppMetrics().map(({ type, name, cpu }) => ({
        name: name ?? type,
        percent: Math.round(cpu.percentCPUUsage),
      })),
    )
    .catch(() => null);
  if (!metrics) return '';
  const busy = metrics.filter(({ percent }) => percent > 5);
  return busy
    .map((item) => `, ${item.name} ${String(item.percent)} %`)
    .join('');
}

async function step(name, work_) {
  const start = Date.now();
  let isDone = false;
  try {
    await work_();
    isDone = true;
  } finally {
    const load = await measureLoad();
    console.log(
      `${isDone ? '✓' : '✗'} ${name} (${String(Date.now() - start)} ms${load})`,
    );
  }
}

const ai = await offerFakeAi(work);
const server = new FakeSonora();
const song = new Uint8Array(makeSong({}, { seconds: 30 }));
const bigSong = new Uint8Array(makeSong({}, { seconds: 240 }));
server.audio = () => song;
/** Hierüber gibt der Server der App weiter, was ein Handy bei ihr bestellt. */
let orders = null;
const proxy = http.createServer(async (request, response) => {
  if (/^\/api\/v1\/remote-players\/[^/]+\/orders/.test(request.url)) {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('event: hello\ndata: {}\n\n');
    orders = response;
    return;
  }
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const answer = await server.fetch(`http://fake${request.url}`, {
    method: request.method,
    headers: request.headers,
    ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
  });
  response.writeHead(answer.status, Object.fromEntries(answer.headers));
  response.end(Buffer.from(await answer.arrayBuffer()));
});

let run;
let failed = false;
try {
  const music = path.join(work, 'Müsik');
  for (const [index, title] of ['Eins', 'Zwei', 'Drei'].entries()) {
    writeSong(
      path.join(music, 'Übung', 'Erstes Album', `0${index + 1} ${title}.wav`),
      {
        TIT2: title,
        TPE1: 'Die Übung',
        TALB: 'Erstes Album',
        TRCK: String(index + 1),
      },
      { seconds: 30, hertz: 220 * (index + 1), picture: index === 0 },
    );
  }

  await step('startet mit der Frage nach der Musik', async () => {
    run = await launch('lokal');
    await run.page.getByText('Musikquelle wählen').waitFor();
    await run.page.waitForTimeout(1200);
    await run.shot('1-start');
  });

  await step('liest einen Musikordner ohne Server ein', async () => {
    await run.app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = () =>
        Promise.resolve({ canceled: false, filePaths: [folder] });
    }, music);
    await run.page.getByRole('button', { name: /Ohne Server starten/ }).click();
    await run.ui().getByText('Erstes Album').first().waitFor();
    await endTour();
    await run.page.getByRole('button', { name: 'Regal' }).click();
    await run.page.getByRole('slider').waitFor();
    await run.page.waitForTimeout(1200);
    await run.shot('2-regal');
  });

  await step('zeigt nach einem Update von selbst, was neu ist', async () => {
    const newest = run.ui().getByRole('tab', { selected: true });
    const done = run.ui().getByRole('button', { name: 'Alles klar' });
    const frame = run.page.frames().find((item) => item.url().includes('ui.'));
    await closeSettings();
    await frame.evaluate(() => {
      window.localStorage.setItem('sonora.news.seen.v1', '1.6.1');
      window.location.reload();
    });
    await run.ui().getByText('Neu in Sonora').waitFor();
    await run.page.waitForTimeout(1500);
    await run.shot('2b-neuigkeiten');
    await done.click();
    await newest.waitFor({ state: 'detached' });

    await run.page.getByRole('button', { name: 'Regal' }).click();
    await run.page.getByRole('button', { name: 'Einstellungen' }).click();
    await run.page.getByRole('button', { name: 'Ansehen' }).click();
    await run
      .ui()
      .getByRole('tab', { name: /Sonora 1\.0/ })
      .click();
    await run.ui().getByText('Auch ohne Server').waitFor();
    await done.click();
    await newest.waitFor({ state: 'detached' });
    await run.page.getByRole('button', { name: 'Regal' }).click();
    await run.page.getByRole('slider').waitFor();
  });

  await step('spielt, springt weiter und hält an', async () => {
    await run.page.getByRole('button', { name: 'Abspielen' }).click();
    assert.equal(await playing(run), 'Eins');
    await run.call('command', { command: 'next' });
    await run.page.waitForTimeout(1500);
    assert.equal(await playing(run), 'Zwei');
    await run.shot('3-spielt');
    await run.call('command', { command: 'toggle' });
    await run.page.waitForTimeout(600);
  });

  await step('schickt den Ton an einen AirPlay-Lautsprecher', async () => {
    const { FakeSpeaker } = (
      await runnerImport(path.join(root, 'tests/fake-speaker.ts'))
    ).module;
    const { announce } = (
      await runnerImport(path.join(root, 'tests/announce.ts'))
    ).module;
    const speaker = await FakeSpeaker.start(null, '0.0.0.0');
    const quiet = await announce('Probe', speaker.port);
    try {
      await run.page
        .getByRole('button', { name: 'Lautsprecher' })
        .first()
        .click();
      await run.page.getByRole('button', { name: 'Probe' }).click();
      await run.page.getByText('Spielt mit').waitFor();
      await run.call('command', { command: 'toggle' });
      await run.page.waitForTimeout(2500);
      await run.shot('4-lautsprecher');
      assert.ok(speaker.requests.includes('POST /pair-setup'));
      assert.ok(!speaker.requests.includes('ANNOUNCE'), 'nur altes AirPlay');
      const loudest = Math.max(
        ...speaker.packets.map(({ pcm }) => Math.abs(pcm.readInt16LE(200))),
      );
      assert.ok(loudest > 300, `Es kommt nur Stille an (${loudest})`);
      const numbers = speaker.packets.map(({ sequence }) => sequence);
      assert.equal(new Set(numbers).size, numbers.length);
      await run.page.getByRole('button', { name: 'Dieser Rechner' }).click();
      await run.page.getByText('Spielt hier').waitFor();
    } finally {
      quiet();
      speaker.stop();
    }
  });

  await step('zeigt ohne Server auch Galaxie, Radio und Wecker', async () => {
    await closeSettings();
    await open('galaxy');
    await run.ui().getByText('Ruhig').first().waitFor();
    await run.page.waitForTimeout(1500);
    await run.shot('5-galaxie');
    // Schnelles Blättern darf die Bühne nicht aus dem Tritt bringen.
    for (let round = 0; round < 6; round += 1) {
      for (const view of ['radio', 'alarm', 'overview', 'galaxy']) {
        await open(view);
        await run.page.waitForTimeout(round * 40);
      }
    }
    await open('radio');
    await run.ui().getByRole('heading', { name: 'Radio' }).first().waitFor();
    await open('alarm');
    await run.ui().getByText('Sonora laufen').waitFor();
    await run.shot('6-wecker');
    await open('admin');
    await run.ui().getByText('Alles eingelesen').waitFor();
    await run.shot('7-verwaltung');
  });

  await step('holt sich eine eigene KI und feilt mit ihr', async () => {
    await open('playlists/neu-beschreiben');
    await run.ui().getByText('Noch kein KI-Modell').waitFor();
    await run.ui().getByRole('button', { name: 'KI aussuchen' }).click();
    ai.line.bytesPerSecond = 900_000;
    await run.page.getByRole('button', { name: 'Laden', exact: true }).click();
    await run.page.waitForTimeout(1500);
    await run.shot('7a-ki-laedt');
    await run.page.getByRole('button', { name: 'Anhalten' }).click();
    ai.line.bytesPerSecond = 50_000_000;
    await run.page.getByRole('button', { name: 'Weiterladen' }).click();
    await run.page.getByText('Hellwach').waitFor();
    assert.ok(ai.line.requests.at(-1).start > 0, 'fängt nicht von vorn an');
    await run.shot('7a-ki-wach');
    await closeSettings();
    await run
      .ui()
      .getByLabel('Beschreibe, was du hören möchtest')
      .fill('Die Übung');
    await run
      .ui()
      .getByRole('button', { name: /^Berechnet von Gemma/ })
      .waitFor();
    await run.ui().getByRole('button', { name: 'Aussuchen lassen' }).click();
    const wish = run.ui().getByLabel('Gewünschte Änderung');
    await wish.fill('ruhiger bitte');
    await wish.press('Enter');
    await run.ui().getByText('Take 2').waitFor();
    await run.shot('7a-ki-gespraech');
  });

  await step('liest in Kopfkino aus einem Hörbuch vor', async () => {
    const books = path.join(work, 'Hörbücher');
    for (const part of [1, 2]) {
      writeSong(
        path.join(books, 'Momo', `0${part}.wav`),
        { TIT2: `Kapitel ${part}`, TPE1: 'Michael Ende', TALB: 'Momo' },
        { seconds: 50, hertz: 180 },
      );
    }
    await run.app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = () =>
        Promise.resolve({ canceled: false, filePaths: [folder] });
    }, books);
    await open('overview');
    await run.ui().getByRole('button', { name: 'Mehr', exact: true }).click();
    await run
      .ui()
      .getByRole('button', { name: /Kopfkino/ })
      .click();
    await run.ui().getByRole('button', { name: 'Zur Musik' }).waitFor();
    await open('kopfkino/shelf');
    await run.ui().getByRole('button', { name: 'Ordner wählen' }).click();
    await run.ui().getByRole('button', { name: /^Momo/ }).click();
    await run.ui().getByRole('button', { name: 'Anfangen' }).click();
    // Bis das Buch beginnt, klingt die Musik noch einen Moment weiter.
    await untilReady(async () => /Momo/.test((await playing(run)) ?? ''));
    // Ohne nächsten Titel springt „Weiter“ 30 Sekunden.
    await run.call('command', { command: 'next' });
    const { player } = await untilReady(async () => {
      const state = await run.call('state');
      return state.player.position > 29 ? state : null;
    });
    assert.equal(player.artist, 'Michael Ende');
    await run.page.waitForTimeout(1200);
    await run.shot('7b-kopfkino');
    await run.call('command', { command: 'toggle' });
    await untilReady(
      async () => !(await run.call('state')).player.playing || null,
    );
    await run.ui().getByRole('button', { name: 'Player schließen' }).click();
    await run.ui().getByRole('button', { name: 'Zur Musik' }).click();
    await run.ui().getByRole('button', { name: 'Mehr', exact: true }).waitFor();
    assert.equal((await run.call('state')).storage.trackCount, 3);
  });

  await step('feiert eine Party ohne Server', async () => {
    await open('jam');
    await run.ui().getByRole('button', { name: 'Party starten' }).click();
    const { items } = await untilReady(async () => {
      const answer = await askSonora('/api/v1/jams');
      return answer.items.length > 0 ? answer : null;
    });
    await run.page.waitForTimeout(1500);
    await run.shot('8-party');
    // Ein Gast tritt über denselben Weg bei wie ein Handy im WLAN.
    const { session } = await askSonora(`/api/v1/jams/${items[0].id}`);
    const { inviteCode } = session;
    const origin = await engineOrigin();
    const page = await fetch(`${origin}/?party=${inviteCode}`);
    assert.match(await page.text(), /<div id="root">/);
    const joined = await fetch(`${origin}/api/v1/party/${inviteCode}/join`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nickname: 'Ada' }),
    });
    assert.ok(joined.ok, `Beitreten: ${String(joined.status)}`);
  });

  await step('bemerkt neue Musik von selbst', async () => {
    writeAiff(path.join(music, 'Übung', 'Selten.aiff'), 2);
    await untilReady(
      async () => (await run.call('state')).storage.trackCount === 4,
    );
  });

  await step('spielt ein Format, das Chromium nicht kennt', async () => {
    const [apple] = (await askSonora('/api/v1/tracks?limit=50')).items.filter(
      ({ container }) => container === 'AIFF',
    );
    assert.ok(apple, 'Die AIFF-Datei fehlt');
    const frame = run.page.frames().find((item) => item.url().includes('ui.'));
    const type = await frame.evaluate(async (id) => {
      const response = await fetch(`/api/stream/${id}?format=raw`);
      return `${response.headers.get('content-type')} ${String((await response.arrayBuffer()).byteLength > 5000)}`;
    }, apple.id);
    assert.equal(type, 'audio/mpeg true');
  });

  await step('sichert, lädt herunter und spult zurück', async () => {
    await open('admin/backup');
    await run.ui().getByRole('button', { name: 'Jetzt sichern' }).click();
    const { bootId } = await untilReady(async () => {
      const list = await askSonora('/api/v1/admin/backups');
      return list.backups.length > 0 && !list.job ? list : null;
    });
    await run.ui().getByText('Von dir').last().click();
    await run.shot('9-sicherung');

    const saved = path.join(work, 'sicherung.db.gz');
    await run.app.evaluate(({ session }, file) => {
      session.defaultSession.once('will-download', (_event, item) => {
        item.setSavePath(file);
      });
    }, saved);
    await run.ui().getByRole('button', { name: 'Herunterladen' }).click();
    await untilReady(
      () => fs.existsSync(saved) && fs.statSync(saved).size > 1000,
    );

    await run
      .ui()
      .getByRole('button', { name: 'Zurück zu diesem Stand' })
      .click();
    await run.ui().getByRole('button', { name: 'Wiederherstellen' }).click();
    await untilReady(async () => {
      const list = await askSonora('/api/v1/admin/backups').catch(() => null);
      return list?.bootId && list.bootId !== bootId;
    });
    // Die Kassette deckt alles zu, bis sich die Oberfläche neu geöffnet hat.
    await run.ui().getByRole('alertdialog').waitFor({ state: 'detached' });
    await run.ui().locator('#start').waitFor({ state: 'detached' });
    await run.ui().getByText('Vor dem Zurückspielen').first().waitFor();
    await run.shot('10-zurueckgespult');
    assert.equal((await run.call('state')).local.broken, false);
  });

  await step('brennt ein Album auf CD und stellt sie ins Regal', async () => {
    const [album] = (await askSonora('/api/v1/albums?limit=5')).items;
    await run.page.getByRole('button', { name: 'CDs', exact: true }).click();
    await run.page.getByText('Brenn deine erste CD').waitFor();
    await run.page.waitForTimeout(900);
    await run.shot('10a-leeres-regal');
    // Von hier geht es auch direkt zur KI.
    await run.page
      .getByRole('button', { name: 'Von der KI zusammenstellen' })
      .click();
    await run.page.getByText('Brenn deine erste CD').waitFor({
      state: 'detached',
    });
    await untilReady(() =>
      run.page
        .frames()
        .some((frame) => frame.url().endsWith('#/playlists/neu-beschreiben')),
    );
    await run.page.getByRole('button', { name: 'CDs', exact: true }).click();
    await run.page.getByRole('button', { name: 'Musik aussuchen' }).click();
    const pick = run.page
      .getByRole('dialog')
      .getByRole('button', { name: new RegExp(album.title) });
    await pick.waitFor();
    await run.page.waitForTimeout(700);
    await run.shot('10b-musik-aussuchen');
    await run.page
      .getByRole('dialog')
      .getByRole('button', { name: /Von der KI zusammenstellen/ })
      .waitFor();
    await pick.click();
    await run.page.getByText('Rohling liegt bereit').waitFor();
    await run.page.getByLabel('Name der CD').fill('Für die Küche');
    await run.page.waitForTimeout(1200);
    await run.shot('11-brenntisch');
    await run.page
      .getByRole('button', { name: 'Brennen', exact: true })
      .click();
    await run.page.getByRole('button', { name: /^CDs/ }).first().waitFor();
    await untilReady(
      async () => (await run.call('state')).burner.job?.phase === 'burning',
    );
    await run.page.waitForTimeout(900);
    await run.shot('12-brennt');
    // Die Scheibe legt sich in ihre Hülle und gleitet ins Regal.
    await run.page.getByRole('slider').waitFor();
    await run.page.getByText(/^Gebrannt am \d+\. /).waitFor();
    const { discs } = await run.call('cds');
    assert.equal(discs.length, 1);
    assert.equal(discs[0].title, 'Für die Küche');
    assert.equal(discs[0].burns.length, 1);
    await run.page.waitForTimeout(1200);
    await run.shot('13-cd-regal');
  });

  await step(
    'druckt die Hülle und macht aus der CD eine Playlist',
    async () => {
      await run.page.getByRole('button', { name: 'Hülle drucken' }).click();
      await run.page.waitForTimeout(900);
      await run.shot('14-huelle-drucken');
      await run.page.getByRole('button', { name: 'Als PDF sichern' }).click();
      const file = path.join(work, 'huelle.pdf');
      await untilReady(() => fs.existsSync(file) && fs.statSync(file).size > 0);
      fs.copyFileSync(file, path.join(shots, 'huelle.pdf'));
      assert.equal(fs.readFileSync(file).subarray(0, 5).toString(), '%PDF-');
      await run.page
        .getByRole('button', { name: 'Als PDF sichern' })
        .waitFor({ state: 'detached' });
      await run.page
        .getByRole('button', { name: 'Als Playlist sichern' })
        .click();
      await run.ui().getByText('Für die Küche').first().waitFor();
      const { playlists } = await askSonora('/api/v1/playlists');
      assert.ok(playlists.some(({ name }) => name === 'Für die Küche'));
    },
  );

  await step('liest eine Musik-CD mit Namen ein', async () => {
    // Der Schritt davor hat die Seite der CDs gerade erst geschlossen.
    await run.page
      .getByRole('button', { name: 'Fertig' })
      .waitFor({ state: 'detached' });
    await run.page.getByRole('button', { name: 'CDs', exact: true }).click();
    await run.page.getByRole('button', { name: 'CD einlesen' }).click();
    await run.page.getByText('Bevor es losgeht').waitFor();
    await run.page.waitForTimeout(700);
    await run.shot('15-einlesen-hinweis');
    await run.page
      .getByRole('button', { name: 'Verstanden, nur für mich' })
      .click();
    await run.page.getByLabel('Name des Albums').waitFor();
    await run.page.waitForTimeout(900);
    await run.shot('16-einlesen-titel');
    await run.page.getByRole('button', { name: /Titel einlesen$/ }).click();
    await run.page.getByText('Liegt in deiner Musik').waitFor();
    await run.page.waitForTimeout(700);
    await run.shot('17-eingelesen');
    const { folder } = (await run.call('state')).rip.job;
    const files = fs.readdirSync(folder);
    assert.ok(files.includes('01 Lied 1.flac'), files.join(', '));
    // Die folgenden Schritte zählen wieder die Musik von vorher.
    // Windows gibt frisch gelesene Dateien erst nach einem Moment frei.
    fs.rmSync(path.dirname(folder), {
      recursive: true,
      force: true,
      maxRetries: 20,
      retryDelay: 250,
    });
    await run.call('folders/rescan', {});
    await untilReady(
      async () => (await run.call('state')).storage.trackCount === 4,
    );
    await run.page.getByRole('button', { name: 'Zurück zum Regal' }).click();
    await run.page.getByRole('button', { name: 'Fertig' }).click();
  });

  await step('findet nach dem Neustart alles wieder', async () => {
    assert.deepEqual(run.errors, []);
    await run.app.close();
    run = await launch('lokal');
    await run.ui().getByText('Erstes Album').first().waitFor();
    const state = await run.call('state');
    assert.equal(state.storage.trackCount, 4);
    await run.app.close();
  });

  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  const address = `127.0.0.1:${proxy.address().port}`;

  await step('verbindet sich mit einem Server und meldet sich an', async () => {
    run = await launch('server');
    await run.page.getByLabel('Adresse deines Servers').fill(address);
    await run.page.getByRole('button', { name: 'Verbinden' }).click();
    await run.ui().getByLabel('Benutzername').fill('mia');
    await run.ui().locator('input[type=password]').first().fill('geheim');
    await run
      .ui()
      .getByRole('button', { name: /^anmelden$/i })
      .click();
    await untilReady(async () => (await run.call('state')).userName === 'mia');
  });

  await step('spielt viele große Titel nacheinander', async () => {
    await endTour();
    // So groß, dass jede Antwort offen bleibt, während der Titel läuft.
    server.audio = () => bigSong;
    const frame = run.page.frames().find((item) => item.url().includes('ui.'));
    const tracks = Array.from({ length: 12 }, (_, index) =>
      server.track(`t${String((index % 3) + 1)}`),
    );
    await frame.evaluate((detail) => {
      window.dispatchEvent(new CustomEvent('sonora:play-tracks', { detail }));
    }, tracks);
    for (let index = 0; index < 10; index += 1) {
      assert.equal(await playing(run), `Titel ${String((index % 3) + 1)}`);
      await run.call('command', { command: 'next' });
      await run.page.waitForTimeout(400);
    }
    const start = Date.now();
    await askSonora('/api/v1/albums/a1');
    assert.ok(Date.now() - start < 3000, 'Der Ton blockiert die Seiten');
    await run.call('command', { command: 'toggle' });
    server.audio = () => song;
  });

  await step('lässt sich vom Handy steuern', async () => {
    const order = (id, content) =>
      orders.write(
        `event: order\ndata: ${JSON.stringify({ id, from: 'iPhone', order: content })}\n\n`,
      );
    const reports = () =>
      server.requests
        .filter(
          ({ method, path: at }) =>
            method === 'PUT' && at.startsWith('/api/v1/remote-players/'),
        )
        .map(({ body }) => JSON.parse(body));
    // Erst wenn die App zuhört, kann ein Handy etwas bei ihr bestellen.
    await untilReady(() => orders !== null);
    order('o1', {
      type: 'queue',
      tracks: ['t4', 't2'].map((id) => server.track(id)),
      startIndex: 1,
      positionSec: 0,
      autoPlay: true,
      repeat: 'off',
      shuffle: false,
    });
    await untilReady(() => reports().some(({ answers }) => answers === 'o1'));
    assert.equal(await playing(run), 'Titel 2');
    await run.ui().getByLabel('iPhone steuert mit').first().waitFor();
    order('o2', { type: 'command', command: { command: 'previous' } });
    assert.equal(await playing(run), 'Stille Nacht');
    order('o3', { type: 'command', command: { command: 'pause' } });
    await untilReady(async () => !(await run.call('state')).player.playing);
    await untilReady(() => reports().some(({ answers }) => answers === 'o3'));
  });

  await step('ruht versteckt und spielt trotzdem weiter', async () => {
    const setShown = (shown) =>
      run.app.evaluate(({ BrowserWindow }, next) => {
        const [main] = BrowserWindow.getAllWindows();
        if (next) main.show();
        else main.hide();
      }, shown);
    const frame = run.page.frames().find((item) => item.url().includes('ui.'));
    const isQuiet = () =>
      frame.evaluate(() => document.documentElement.hasAttribute('data-quiet'));
    await setShown(false);
    await untilReady(isQuiet);
    await run.call('command', { command: 'toggle' });
    await playing(run);
    await run.call('command', { command: 'next' });
    await playing(run);
    await run.call('command', { command: 'toggle' });
    await setShown(true);
    await untilReady(async () => !(await isQuiet()));
  });

  await step('schrumpft zum kleinen Plattenspieler und zurück', async () => {
    // So schmal ist das Fenster auf einem kleinen Notebook mit Fensterknöpfen.
    const before = await run.app.evaluate(({ BrowserWindow }) => {
      const [main] = BrowserWindow.getAllWindows();
      const size = main.getSize();
      main.setSize(900, 700);
      return size;
    });
    await run.shot('10-schmal');
    const opening = run.app.waitForEvent('window');
    // Klappt schon der Klick nicht, soll der Test das sagen und nicht das Warten.
    opening.catch(() => undefined);
    await run.page
      .getByRole('button', { name: 'Kleiner Plattenspieler' })
      .click({ timeout: 8000 });
    const mini = await opening;
    await mini.getByRole('button', { name: 'Abspielen' }).click();
    await mini.getByRole('button', { name: 'Pause' }).click();
    await mini
      .screenshot({ path: path.join(shots, '10-mini.png'), timeout: 8000 })
      .catch(() => undefined);
    await Promise.all([
      mini.waitForEvent('close'),
      mini.getByRole('button', { name: 'Zurück zum großen Fenster' }).click(),
    ]);
    await run.app.evaluate(({ BrowserWindow }, size) => {
      BrowserWindow.getAllWindows()[0].setSize(...size);
    }, before);
  });

  await step('wechselt den Server und findet zurück', async () => {
    await run.page
      .getByRole('button', { name: 'Sonora', exact: true })
      .first()
      .click();
    await run.page.getByRole('button', { name: 'Server wechseln' }).click();
    await run.page.getByText('Musikquelle wählen').waitFor();
    await run.shot('11-server');
    await run.page.getByRole('button', { name: /als mia/ }).click();
    await untilReady(async () => (await run.call('state')).userName === 'mia');
    await run.ui().locator('[data-studio-dock]').waitFor();
  });

  await step('packt ein Album ein', async () => {
    const { saved } = await run.call('collections/add', {
      kind: 'album',
      id: 'a1',
      wait: true,
    });
    assert.equal(saved, 2);
  });

  // Nur Windows und macOS verschlüsseln den Schlüssel ohne weitere Dienste.
  if (process.platform !== 'linux') {
    await step('bleibt nach dem Neustart angemeldet', async () => {
      const stored = fs.readFileSync(
        path.join(work, 'server', 'settings.json'),
        'utf8',
      );
      assert.ok(!stored.includes(server.token), 'Schlüssel steht im Klartext');
      await run.app.close();
      run = await launch('server');
      assert.equal((await run.call('state')).userName, 'mia');
    });
  }

  await step('spielt ohne Verbindung aus dem Koffer', async () => {
    proxy.closeAllConnections();
    await new Promise((resolve) => proxy.close(resolve));
    await run.call('retry', {});
    assert.equal((await run.call('state')).connection, 'lost');
    await run.page
      .getByRole('button', { name: /^Koffer/ })
      .first()
      .click();
    // Der erste Knopf mit diesem Namen sitzt in der Titelleiste.
    await run.page.getByRole('button', { name: 'Abspielen' }).last().click();
    assert.equal(await playing(run), 'Titel 1');
    await run.shot('9-offline');
    assert.deepEqual(run.errors, []);
  });
} catch (error) {
  failed = true;
  console.error(error);
  await run?.shot('fehler');
  // Bilder aus dem Lauf sind umständlich zu holen; der Text reicht oft.
  for (const frame of run?.page.frames() ?? []) {
    const text = await frame
      .evaluate(() => `${window.location.hash}\n${document.body.innerText}`)
      .catch(() => '');
    console.error('Auf dem Schirm:', text.slice(0, 1500));
  }
  console.error('Fehler im Fenster:', run?.errors);
} finally {
  await run?.app.close().catch(() => undefined);
  ai.close();
  if (proxy.listening) proxy.close();
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(failed ? 1 : 0);
