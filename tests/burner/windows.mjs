/**
 * Lässt Windows auf einen nachgebauten Brenner brennen und prüft, was dort
 * ankommt. Braucht Windows und Rechte zum Einbinden von iSCSI.
 *
 *   node --experimental-strip-types tests/burner/windows.mjs
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { makeCdText } from '../../src/main/burning/cd-text.ts';
import { serveIscsi, TARGET_NAME } from './iscsi-target.mjs';
import { ScsiBurner } from './scsi-burner.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sonora-brenner-'));
const results = path.join(root, 'test-results');
fs.mkdirSync(results, { recursive: true });
const log = fs.createWriteStream(path.join(results, 'brenner.log'));

const device = new ScsiBurner();
await serveIscsi(device, { log: (line) => log.write(`${line}\n`) });

function powershell(script) {
  return execFileSync(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8', timeout: 90_000 },
  ).trim();
}
// Blockiert den eigenen Faden nicht: Der Brenner antwortet hier mit.
function powershellAside(script) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      script,
    ]);
    let text = '';
    child.stdout.on('data', (data) => (text += data));
    child.stderr.on('data', (data) => (text += data));
    child.on('exit', (code) =>
      code === 0 ? resolve(text.trim()) : reject(new Error(text)),
    );
  });
}

powershell('Start-Service MSiSCSI');
console.log(
  await powershellAside(
    `$ErrorActionPreference='Stop'; New-IscsiTargetPortal -TargetPortalAddress 127.0.0.1 | Out-Null; Connect-IscsiTarget -NodeAddress '${TARGET_NAME}' | Out-Null; Start-Sleep 3; Get-CimInstance Win32_CDROMDrive | Format-List Name,Drive,MediaLoaded,Status | Out-String`,
  ),
);

const messages = [];
const waiting = new Set();
const helper = spawn(path.join(root, 'build/burner/sonora-brenner.exe'));
helper.stderr.pipe(process.stderr);
readline.createInterface({ input: helper.stdout }).on('line', (line) => {
  log.write(`> ${line}\n`);
  if (!line.includes('"write"')) console.log(line);
  messages.push(JSON.parse(line));
  for (const look of waiting) look();
});
function until(check, seconds = 60) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting.delete(look);
      reject(new Error('Der Brenner meldet sich nicht.'));
    }, seconds * 1000);
    const look = () => {
      const index = messages.findIndex(check);
      if (index < 0) return;
      clearTimeout(timer);
      waiting.delete(look);
      const [message] = messages.splice(0, index + 1).slice(-1);
      resolve(message);
    };
    waiting.add(look);
    look();
  });
}
const order = (what) => helper.stdin.write(`${JSON.stringify(what)}\n`);
const isOver = ({ type }) => type === 'done' || type === 'failed';
const hasDisc = (disc) => (message) =>
  message.type === 'drives' &&
  message.drives.some((drive) => drive.disc === disc);

async function step(name, run) {
  try {
    await run();
    console.log(`✓ ${name}`);
  } catch (error) {
    console.error(`✗ ${name}\n`, error);
    process.exitCode = 1;
  }
}

let drive;
await step('findet das Laufwerk, noch ohne CD', async () => {
  const message = await until(hasDisc('empty'), 30);
  drive = message.drives[0].id;
});
await step('erkennt einen Rohling', async () => {
  device.insert('cdr');
  const message = await until(hasDisc('blank'), 30);
  assert.ok(message.drives[0].sectors > 350_000);
});

const seconds = [10, 5, 7];
const tracks = seconds.map((value) => value * 75);
const pcm = Buffer.alloc(tracks.reduce((a, b) => a + b, 0) * 2352);
for (let at = 0; at < pcm.length; at += 4) {
  pcm.writeInt16LE(Math.round(Math.sin(at / 900) * 20000), at);
  pcm.writeInt16LE((at / 4) % 32768, at + 2);
}
const packs = makeCdText({
  title: 'Sommer am See',
  artist: 'Verschiedene',
  tracks: seconds.map((value) => ({ title: `Größe ${value}`, artist: 'Ich' })),
});

await step('brennt eine Audio-CD', async () => {
  const file = path.join(work, 'ton.pcm');
  const text = path.join(work, 'text.bin');
  fs.writeFileSync(file, pcm);
  fs.writeFileSync(text, packs);
  order({ do: 'sound', drive, pcm: file, tracks, text, speed: 24 });
  const end = await until(isOver, 120);
  assert.equal(end.type, 'done', JSON.stringify(end));
});
const { writes } = device.media ?? { writes: [] };
console.log(
  'Geschrieben:',
  writes.length,
  writes
    .slice(0, 2)
    .map(({ lba, count, size, mode }) => ({ lba, count, size, mode })),
  writes.slice(-1).map(({ lba, count }) => ({ lba, count })),
  device.media?.cueSheet?.toString('hex'),
);
console.log(
  'Unbekannt:',
  [...device.unknown].map((code) => code.toString(16)),
);
if (writes.length > 0) {
  const all = Buffer.concat(writes.map(({ data }) => data));
  fs.writeFileSync(
    path.join(results, 'abbild.bin'),
    all.subarray(0, 60_000_000),
  );
}
helper.stdin.end();
setTimeout(() => process.exit(), 3000);
