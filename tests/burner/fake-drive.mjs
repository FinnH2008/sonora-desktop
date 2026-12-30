/**
 * Ein CD-Laufwerk zum Ausprobieren: spricht wie der Helfer unter Windows,
 * brennt aber nur in Gedanken. `SONORA_BURNER` zeigt der App den Weg hierher.
 */
import fs from 'node:fs';
import readline from 'node:readline';

/** So lange dauert ein Brand, in Schritten zu 60 Millisekunden. */
const STEPS = 45;

let disc = 'blank';
/** Der zuletzt gebrannte Ton samt Titellängen und CD-Text. */
let burnt = null;
/** Ohne gebrannte CD liegt diese Musik-CD „im Laufwerk“. */
const PRESSED = [300, 375, 450];

function toc() {
  const lengths = burnt?.tracks ?? PRESSED;
  let start = 0;
  const tracks = lengths.map((length, index) => {
    const track = { number: index + 1, start, audio: true };
    start += length;
    return track;
  });
  const text = burnt ? burnt.text.toString('base64') : '';
  return { drive: 'E:', tracks, leadOut: start, text };
}

async function rip({ start, sectors, file }) {
  isCancelled = false;
  const sound = burnt
    ? burnt.pcm.subarray(start * 2352, (start + sectors) * 2352)
    : Buffer.alloc(sectors * 2352, start % 251);
  for (let step = 1; step <= 5; step += 1) {
    await pause(40);
    if (isCancelled) {
      tell({ type: 'failed', problem: { code: 'cancelled', message: '' } });
      return;
    }
    tell({ type: 'progress', step: 'read', done: step / 5 });
  }
  fs.writeFileSync(file, sound);
  tell({ type: 'done', hasPauses: false });
}
let isCancelled = false;

const tell = (message) => {
  process.stdout.write(`${JSON.stringify(message)}\n`);
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function report() {
  tell({
    type: 'drives',
    drives: [
      {
        id: 'probe',
        name: 'Probebrenner',
        letter: 'E:',
        disc,
        sectors: disc === 'blank' ? 359_849 : 0,
        names: disc === 'blank' ? true : null,
      },
    ],
  });
}

async function burn() {
  isCancelled = false;
  tell({ type: 'progress', step: 'prepare', done: 0 });
  await pause(300);
  for (let step = 0; step <= STEPS; step += 1) {
    if (isCancelled) {
      tell({ type: 'failed', problem: { code: 'cancelled', message: '' } });
      return;
    }
    tell({ type: 'progress', step: 'write', done: step / STEPS });
    await pause(60);
  }
  tell({ type: 'progress', step: 'finish', done: 1 });
  await pause(300);
  disc = 'used';
  tell({ type: 'done', hasPauses: false, hasText: true });
  report();
}

const lines = readline.createInterface({ input: process.stdin });
lines.on('line', (line) => {
  const order = JSON.parse(line);
  if (order.do === 'sound') {
    burnt = {
      pcm: fs.readFileSync(order.pcm),
      tracks: order.tracks,
      text: fs.readFileSync(order.text),
    };
    void burn();
  } else if (order.do === 'files') void burn();
  else if (order.do === 'toc') {
    tell({ type: 'done', hasPauses: false, toc: toc() });
  } else if (order.do === 'rip') void rip(order);
  else if (order.do === 'cancel') isCancelled = true;
  else {
    disc = order.do === 'eject' ? 'empty' : 'blank';
    if (order.do === 'erase') burnt = null;
    tell({ type: 'done', hasPauses: false });
    report();
  }
});
lines.on('close', () => {
  process.exit(0);
});
report();
