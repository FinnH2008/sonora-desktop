/**
 * Die KI auf diesem Rechner, ohne Attrappen: Die fertige App holt sich die
 * echte Engine und ein echtes Modell und baut damit Playlists. Nur Windows.
 *
 *   node tests/ai.e2e.mjs release/win-unpacked/Sonora.exe gemma-e2b
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { _electron } from 'playwright-core';
import { runnerImport } from 'vite';
import { writeSong } from './audio-fixture.ts';

const root = path.resolve(import.meta.dirname, '..');
const program = path.resolve(process.argv[2]);
const wanted = process.argv.slice(3);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sonora-ki-'));
const shots = path.join(root, 'test-results');
fs.mkdirSync(shots, { recursive: true });

const { AI_SOURCES } = (
  await runnerImport(path.join(root, 'src/main/ai/sources.ts'))
).module;

/** Stimmt, was in der App steht, noch mit dem überein, was dort liegt? */
async function checkPins() {
  for (const [id, { url, bytes, sha256 }] of Object.entries(
    AI_SOURCES.models,
  )) {
    const response = await fetch(url, { method: 'HEAD', redirect: 'manual' });
    assert.equal(Number(response.headers.get('x-linked-size')), bytes, id);
    assert.equal(response.headers.get('x-linked-etag'), `"${sha256}"`, id);
    console.log(`✓ ${id} liegt unverändert bereit`);
  }
}

// Am Ende: Energie, Tanzbarkeit, Stimmung, akustisch
const GENRES = [
  ['Klassik', 'Clara Beispiel', 'Nocturne', '1998', 0.12, 0.2, 0.3, 0.95],
  ['Techno', 'Maschinenraum', 'Schaltkreis', '2014', 0.9, 0.9, 0.4, 0.03],
  ['Rock', 'Die Verstärker', 'Vollgas', '1987', 0.88, 0.5, 0.6, 0.06],
  ['Jazz', 'Trio Halbdunkel', 'Spätschicht', '1964', 0.25, 0.4, 0.45, 0.88],
  ['Pop', 'Lina Muster', 'Sommerkleid', '2021', 0.65, 0.75, 0.85, 0.3],
];

/**
 * Die Testlieder sind nur Töne, gemessen klingen sie nach nichts. Damit die
 * Auswahl etwas zu hören hat, bekommen sie die Werte echter Musik.
 */
async function pretendSound(databaseFile) {
  const database = new DatabaseSync(databaseFile);
  const count = GENRES.length * 8;
  const measured = database.prepare(
    "SELECT count(*) AS n FROM track_audio_features WHERE status = 'completed'",
  );
  const end = Date.now() + 90_000;
  while (measured.get().n < count) {
    assert.ok(Date.now() < end, 'Die Messung wird nicht fertig.');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const write = database.prepare(
    `UPDATE track_audio_features
     SET energy = ?, danceability = ?, valence = ?, acousticness = ?
     WHERE track_id IN (
       SELECT t.id FROM tracks t
       JOIN artists a ON a.id = t.primary_artist_id WHERE a.name = ?
     )`,
  );
  for (const [, artist, , , ...sound] of GENRES) {
    assert.equal(Number(write.run(...sound, artist).changes), 8, artist);
  }
  database.close();
}
const music = path.join(work, 'Musik');
for (const [index, [genre, artist, title, year]] of GENRES.entries()) {
  for (let number = 1; number <= 8; number += 1) {
    writeSong(
      path.join(music, artist, `${String(number)}.wav`),
      {
        TIT2: `${title} ${String(number)}`,
        TPE1: artist,
        TALB: `${title} und mehr`,
        TRCK: String(number),
        TCON: genre,
        TYER: year,
      },
      { seconds: 6, hertz: 160 + index * 90 + number * 7 },
    );
  }
}

let app;
let failed = false;
try {
  await checkPins();
  app = await _electron.launch({
    executablePath: program,
    env: { ...process.env, SONORA_DATA_DIR: path.join(work, 'daten') },
    timeout: 60_000,
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(60_000);
  const call = (route, body) =>
    page.evaluate(
      async ([target, data]) =>
        (
          await fetch(
            `/__desktop/${target}`,
            data ? { method: 'POST', body: JSON.stringify(data) } : {},
          )
        ).json(),
      [route, body],
    );
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = () =>
      Promise.resolve({ canceled: false, filePaths: [folder] });
  }, music);
  await page.getByRole('button', { name: /Ohne Server starten/ }).click();
  const ui = page.frameLocator('iframe');
  await ui.getByText('Willkommen', { exact: true }).waitFor();
  await ui.getByRole('button', { name: 'Beenden' }).click();
  const frame = page.frames().find((item) => item.url().includes('ui.'));

  /** Fragt den Kern so, wie es die Oberfläche tut, und misst die Zeit. */
  const ask = async (route, body) => {
    const start = Date.now();
    const answer = await frame.evaluate(
      async ([target, data]) => {
        const response = await fetch(target, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(data),
        });
        return { status: response.status, body: await response.json() };
      },
      [`/api/v1/ai-playlists/${route}`, body],
    );
    const seconds = ((Date.now() - start) / 1000).toFixed(1);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return { ...answer.body, seconds };
  };
  const names = (tracks) =>
    tracks.map(({ title, artistName }) => `${artistName}: ${title}`);

  const [database] = fs
    .readdirSync(path.join(work, 'daten'), { recursive: true })
    .filter((file) => path.basename(file) === 'sonora.db');
  await pretendSound(path.join(work, 'daten', database));

  for (const model of wanted) {
    console.log(`\n${model}`);
    const start = Date.now();
    await call('ai/use', { model });
    let state;
    for (;;) {
      ({ ai: state } = await call('state'));
      assert.equal(state.problem, null);
      if (state.model === model && state.mind === 'awake') break;
      assert.ok(Date.now() - start < 12 * 60_000, 'Das dauert zu lange.');
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    console.log(
      `✓ geladen und wach nach ${String(Math.round((Date.now() - start) / 1000))} s`,
    );
    // Die Laufzeit muss die mitgelieferte sein, nicht die von Windows.
    const modules = execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        '(Get-Process llama-server).Modules | ForEach-Object { $_.FileName }',
      ],
      { encoding: 'utf8' },
    )
      .split(/\r?\n/)
      .filter((file) =>
        /\\(?:msvcp140|vcruntime140|ggml|vulkan)[^\\]*$/i.test(file),
      );
    console.log(modules.join('\n'));
    const runtime = modules.filter((file) =>
      /msvcp140|vcruntime140/i.test(file),
    );
    assert.ok(runtime.length >= 3);
    assert.ok(runtime.every((file) => file.includes('sonora-ki-')));

    const first = await ask('generate', {
      prompt: 'Ruhiges Klavier für einen verregneten Sonntag',
      limit: 8,
      saveAs: 'none',
      isPublic: false,
    });
    console.log(
      `✓ „${first.translation.name}“ nach ${first.seconds} s`,
      names(first.tracks),
    );
    assert.ok(first.tracks.length > 0);

    const second = await ask('refine', {
      message: 'Finde ich gut, aber ein bisschen Jazz dazu',
      trackIds: first.tracks.map(({ id }) => id),
      draft: first.draft,
    });
    console.log(
      `✓ „${second.reply}“ nach ${second.seconds} s`,
      names(second.tracks),
    );
    assert.ok(
      second.tracks.some(({ artistName }) => artistName === 'Trio Halbdunkel'),
      'Der Jazz fehlt.',
    );
  }
  await call('command', { command: 'toggle' }).catch(() => undefined);
  await page
    .screenshot({ path: path.join(shots, 'ki.png'), timeout: 8000 })
    .catch(() => undefined);
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await app?.close().catch(() => undefined);
}
if (!failed) {
  // Mit der App muss auch das Modell gehen.
  await new Promise((resolve) => setTimeout(resolve, 2000));
  const left = execFileSync(
    'tasklist',
    ['/FI', 'IMAGENAME eq llama-server.exe'],
    { encoding: 'utf8' },
  );
  if (left.includes('llama-server.exe')) {
    failed = true;
    console.error('Das Modell läuft nach dem Beenden weiter.');
  } else console.log('\n✓ alles beendet');
}
fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
process.exit(failed ? 1 : 0);
