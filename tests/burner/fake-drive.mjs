/**
 * Ein CD-Laufwerk zum Ausprobieren: spricht wie der Helfer unter Windows,
 * brennt aber nur in Gedanken. `SONORA_BURNER` zeigt der App den Weg hierher.
 */
import readline from 'node:readline';

/** So lange dauert ein Brand, in Schritten zu 60 Millisekunden. */
const STEPS = 45;

let disc = 'blank';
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
  tell({ type: 'done', hasPauses: false });
  report();
}

const lines = readline.createInterface({ input: process.stdin });
lines.on('line', (line) => {
  const order = JSON.parse(line);
  if (order.do === 'sound' || order.do === 'files') void burn();
  else if (order.do === 'cancel') isCancelled = true;
  else {
    disc = order.do === 'eject' ? 'empty' : 'blank';
    tell({ type: 'done', hasPauses: false });
    report();
  }
});
lines.on('close', () => {
  process.exit(0);
});
report();
