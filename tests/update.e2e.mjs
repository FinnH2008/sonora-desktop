/**
 * Spielt der installierten App eine neue Fassung vor und prüft, dass sie sich
 * selbst einspielt und wieder startet. Nur unter Windows.
 *
 *   node tests/update.e2e.mjs <installierte Sonora.exe> <Sonora-Setup.exe>
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';

const [installed, setup] = process.argv
  .slice(2)
  .map((file) => path.resolve(file));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sonora-update-'));
const data = fs.readFileSync(setup);
const digest = `sha256:${createHash('sha256').update(data).digest('hex')}`;

const github = http.createServer((request, response) => {
  if (request.url !== '/latest') {
    response.end(data);
    return;
  }
  response.setHeader('content-type', 'application/json');
  response.end(
    JSON.stringify({
      tag_name: 'v99.0.0',
      body: '- Probe',
      assets: [
        {
          name: 'Sonora-Setup-99.0.0.exe',
          state: 'uploaded',
          size: data.byteLength,
          digest,
          browser_download_url: `http://${request.headers.host}/setup.exe`,
        },
      ],
    }),
  );
});
await new Promise((resolve) => github.listen(0, '127.0.0.1', resolve));

async function until(name, check, seconds) {
  for (let tries = 0; tries < seconds * 2; tries += 1) {
    if (await check()) {
      console.log(`✓ ${name}`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Das passiert nicht: ${name}`);
}

const isRunning = () =>
  execFileSync('tasklist', ['/FI', 'IMAGENAME eq Sonora.exe'], {
    encoding: 'utf8',
  }).includes('Sonora.exe');

// Der Installer räumt den Ordner leer: Fehlt die Datei, hat er gearbeitet.
const marker = path.join(path.dirname(installed), 'vorher.txt');
fs.writeFileSync(marker, 'alt');

const app = await _electron.launch({
  executablePath: installed,
  env: {
    ...process.env,
    SONORA_DATA_DIR: work,
    SONORA_UPDATE_FEED: `http://127.0.0.1:${String(github.address().port)}/latest`,
  },
});
const page = await app.firstWindow();
const call = (route) =>
  page.evaluate(async (target) => {
    const response = await fetch(`/__desktop/${target}`, {
      method: 'POST',
      body: '{}',
    });
    return response.json();
  }, route);

await call('update/look');
let state;
await until(
  'lädt die neue Fassung und prüft sie',
  async () => {
    state = (await call('update/look')).update;
    return state.status === 'ready';
  },
  60,
).catch((error) => {
  console.error(state);
  throw error;
});
assert.equal(state.version, '99.0.0');
const closed = app.waitForEvent('close');
await call('update/install').catch(() => undefined);
await closed;
console.log('✓ beendet sich');
await until('ist neu installiert', () => !fs.existsSync(marker), 90);
await until(
  'startet von selbst wieder',
  () => fs.existsSync(installed) && isRunning(),
  60,
);
github.close();
github.closeAllConnections();
