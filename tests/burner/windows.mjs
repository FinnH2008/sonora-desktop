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
import { runnerImport } from 'vite';
import { makeCdText } from '../../src/main/burning/cd-text.ts';
import { serveIscsi, TARGET_NAME } from './iscsi-target.mjs';
import { ScsiBurner } from './scsi-burner.mjs';

// Diese Datei lädt weitere Module; das kann Node allein nicht, Vite schon.
const { audioTracks, readCdText, TocSchema } = (
  await runnerImport(
    path.join(import.meta.dirname, '../../src/main/ripping/disc-info.ts'),
  )
).module;

const root = path.resolve(import.meta.dirname, '../..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sonora-brenner-'));
const results = path.join(root, 'test-results');
fs.mkdirSync(results, { recursive: true });
const log = fs.createWriteStream(path.join(results, 'brenner.log'));

const device = new ScsiBurner();
/** Die letzten Befehle an das Laufwerk, falls etwas schiefgeht. */
const commands = [];
await serveIscsi(device, {
  log: (line) => {
    log.write(`${line}\n`);
    commands.push(line);
    if (commands.length > 60) commands.shift();
  },
});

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

/** Legt eine neue leere CD ein und wartet, bis Windows sie sieht. */
async function insert(kind) {
  device.insert(null);
  await until(hasDisc('empty'), 30);
  device.insert(kind);
  return until(hasDisc('blank'), 30);
}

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
  assert.equal(message.drives[0].names, true, 'kann Titelnamen schreiben');
});

const seconds = [10, 5, 7];
const tracks = seconds.map((value) => value * 75);
const starts = tracks.map((_, index) =>
  tracks.slice(0, index).reduce((a, b) => a + b, 0),
);
const total = tracks.reduce((a, b) => a + b, 0);
const pcm = Buffer.alloc(total * 2352);
for (let at = 0; at < pcm.length; at += 4) {
  pcm.writeInt16LE(Math.round(Math.sin(at / 900) * 20000), at);
  pcm.writeInt16LE((at / 4) % 32768, at + 2);
}
const packs = makeCdText({
  title: 'Sommer am See',
  artist: 'Verschiedene',
  tracks: seconds.map((value) => ({ title: `Größe ${value}`, artist: 'Ich' })),
});
const pcmFile = path.join(work, 'ton.pcm');
const textFile = path.join(work, 'text.bin');
fs.writeFileSync(pcmFile, pcm);
fs.writeFileSync(textFile, packs);
const soundOrder = {
  do: 'sound',
  pcm: pcmFile,
  tracks,
  text: textFile,
  speed: 24,
};

/** Alles Geschriebene am Stück, samt der Stelle des ersten Sektors. */
function burnt({ writes }) {
  let next = writes[0].lba;
  for (const { lba, count } of writes) {
    assert.equal(lba, next, 'Lücke beim Schreiben');
    next = lba + count;
  }
  return {
    first: writes[0].lba,
    end: next,
    data: Buffer.concat(writes.map(({ data }) => data)),
  };
}

/** Der Kanal Q eines Sektors: zwölf Bytes, je ein Bit neben dem Ton. */
function readQ(data, index) {
  const q = Buffer.alloc(12);
  const start = index * 2448 + 2352;
  for (let bit = 0; bit < 96; bit += 1) {
    if (data[start + bit] & 0x40) q[bit >> 3] |= 0x80 >> (bit & 7);
  }
  return q;
}
const bcd = (value) => (value >> 4) * 10 + (value & 15);

await step('brennt eine Audio-CD in einem Zug', async () => {
  order({ ...soundOrder, drive });
  const end = await until(isOver, 120);
  assert.equal(end.type, 'done', JSON.stringify(end));
  assert.equal(end.hasPauses, false);
  assert.ok(device.media.isClosed);
});

const image = burnt(device.media);
await step('der Ton liegt lückenlos auf der CD', () => {
  const start = -image.first;
  const sound = Buffer.concat(
    Array.from({ length: total }, (_, index) => {
      const at = (start + index) * 2448;
      return image.data.subarray(at, at + 2352);
    }),
  );
  const wrong =
    sound.compare(pcm) === 0 ? -1 : sound.findIndex((v, i) => v !== pcm[i]);
  assert.equal(wrong, -1, `Erster falscher Wert bei ${wrong}`);
});

await step('jeder Titel beginnt an seiner Stelle', () => {
  const found = [];
  let last = '';
  for (let lba = 0; lba < image.end; lba += 1) {
    const q = readQ(image.data, lba - image.first);
    if ((q[0] & 15) !== 1) continue;
    const mark = `${q[1].toString(16)}.${bcd(q[2])}`;
    if (mark !== last) found.push([mark, lba]);
    last = mark;
  }
  assert.deepEqual(found, [
    ...starts.map((lba, index) => [`${index + 1}.1`, lba]),
    ['aa.1', total],
  ]);
});

await step('das Inhaltsverzeichnis stimmt', () => {
  const toc = new Map();
  for (let lba = image.first; lba < -150; lba += 1) {
    const q = readQ(image.data, lba - image.first);
    if ((q[0] & 15) === 1 && q[1] === 0) {
      toc.set(q[2].toString(16), [bcd(q[7]), bcd(q[8]), bcd(q[9])]);
    }
  }
  const msf = (lba) => {
    const at = lba + 150;
    return [Math.floor(at / 4500), Math.floor(at / 75) % 60, at % 75];
  };
  assert.deepEqual(toc.get('a0')?.[0], 1);
  assert.deepEqual(toc.get('a1')?.[0], 3);
  assert.deepEqual(toc.get('a2'), msf(total));
  starts.forEach((lba, index) => {
    assert.deepEqual(toc.get(String(index + 1)), msf(lba));
  });
});

await step('Titel und Künstler stehen im Vorspann', () => {
  const symbols = [];
  for (let lba = image.first; lba < -150; lba += 1) {
    const at = (lba - image.first) * 2448 + 2352;
    for (let i = 0; i < 96; i += 1) symbols.push(image.data[at + i] & 0x3f);
  }
  const bytes = Buffer.alloc((symbols.length / 4) * 3);
  for (let i = 0, to = 0; i < symbols.length; i += 4, to += 3) {
    const [a, b, c, d] = symbols.slice(i, i + 4);
    bytes.writeUIntBE((a << 18) | (b << 12) | (c << 6) | d, to, 3);
  }
  const start = bytes.indexOf(packs);
  assert.ok(start >= 0, 'kein vollständiger Satz gefunden');
  const again = bytes.subarray(start + packs.length, start + 2 * packs.length);
  assert.ok(again.equals(Buffer.from(packs)), 'der Satz wiederholt sich nicht');
});

await step('erkennt, dass die CD jetzt voll ist', async () => {
  await until(hasDisc('used'), 30);
});

await step('liest Inhaltsverzeichnis, CD-Text und Ton zurück', async () => {
  order({ do: 'toc' });
  const listed = await until(isOver, 60);
  assert.equal(listed.type, 'done', JSON.stringify(listed));
  const toc = TocSchema.parse(listed.toc);
  const found = audioTracks(toc);
  assert.deepEqual(
    found.map(({ start, sectors }) => [start, sectors]),
    starts.map((start, index) => [start, tracks[index]]),
  );
  assert.equal(readCdText(toc.text).title, 'Sommer am See');
  assert.equal(readCdText(toc.text).tracks[1]?.title, 'Größe 5');
  const file = path.join(work, 'gelesen.pcm');
  order({
    do: 'rip',
    drive: toc.drive,
    start: found[1].start,
    sectors: found[1].sectors,
    file,
    careful: true,
  });
  const end = await until(isOver, 120);
  assert.equal(end.type, 'done', JSON.stringify(end));
  const original = pcm.subarray(
    starts[1] * 2352,
    (starts[1] + tracks[1]) * 2352,
  );
  assert.ok(fs.readFileSync(file).equals(original), 'anderer Ton gelesen');
});

await step('brennt eine MP3-CD, die Windows lesen kann', async () => {
  const folder = path.join(work, 'mp3');
  fs.mkdirSync(folder);
  const name =
    '01 Größer als wir, ein ziemlich langer Dateiname zum Prüfen.mp3';
  const content = Buffer.alloc(3_000_123, 'Sonora klingt ');
  fs.writeFileSync(path.join(folder, name), content);
  fs.writeFileSync(path.join(folder, '02 Kurz.mp3'), 'kurz');
  await insert('cdr');
  order({ do: 'files', drive, folder, label: 'SOMMER AM SEE' });
  const end = await until(isOver, 120);
  assert.equal(end.type, 'done', JSON.stringify(end));
  assert.ok(device.media.isClosed, 'nicht abgeschlossen');
  const copy = path.join(work, 'kopie');
  fs.mkdirSync(copy);
  const listing = await powershellAside(
    `$ErrorActionPreference='Stop'; Start-Sleep 2; (Get-Volume E).FileSystemLabel; Get-ChildItem E:\\ | ForEach-Object Name; Copy-Item E:\\* '${copy}'`,
  );
  console.log(listing);
  assert.match(listing, /SOMMER AM SEE/);
  assert.ok(fs.readFileSync(path.join(copy, name)).equals(content));
});

await step('leert eine CD-RW und brennt sie neu', async () => {
  await insert('cdrw');
  order({ ...soundOrder, drive });
  assert.equal((await until(isOver, 60)).type, 'done');
  await until(hasDisc('rewritable'), 30);
  order({ do: 'erase', drive });
  const end = await until(isOver, 60);
  assert.equal(end.type, 'done', JSON.stringify(end));
  await until(hasDisc('blank'), 30);
});

await step('ein älteres Laufwerk brennt Titel für Titel', async () => {
  order({ do: 'eject', drive });
  await until(hasDisc('empty'), 30);
  device.canMaster = false;
  await insert('cdr');
  // Das sagt die App schon vor dem Brennen.
  await until(
    (message) =>
      message.type === 'drives' && message.drives[0]?.names === false,
    30,
  );
  order({ ...soundOrder, drive });
  const end = await until(isOver, 60);
  device.canMaster = true;
  if (end.type !== 'done') {
    console.log(JSON.stringify(device.media.tracks), commands.slice(-40));
  }
  assert.equal(end.type, 'done', JSON.stringify(end));
  assert.equal(end.hasPauses, true);
  const sound = Buffer.concat(
    device.media.writes
      .filter(({ size }) => size === 2352)
      .map(({ data }) => data),
  );
  console.log(JSON.stringify(device.media.tracks));
  assert.ok(sound.equals(pcm), 'anderer Ton');
});

await step('bricht auf Wunsch ab', async () => {
  await insert('cdr');
  device.writeDelayMs = 40;
  order({ ...soundOrder, drive });
  await until(({ step: name }) => name === 'write', 60);
  order({ do: 'cancel' });
  const end = await until(isOver, 60);
  device.writeDelayMs = 0;
  assert.equal(end.problem?.code, 'cancelled', JSON.stringify(end));
});

await step('wirft die CD aus', async () => {
  order({ do: 'eject', drive });
  assert.equal((await until(isOver, 60)).type, 'done');
  assert.equal(device.media, null);
  await until(hasDisc('empty'), 30);
});

console.log(
  'Unbekannte Befehle:',
  [...device.unknown].map((code) => code.toString(16)),
);
helper.stdin.end();
await step('der Helfer endet, wenn die App geht', () =>
  Promise.race([
    new Promise((resolve) => helper.once('exit', resolve)),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('läuft noch')), 10_000),
    ),
  ]),
);
process.exit();
