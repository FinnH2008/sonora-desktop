import os from 'node:os';
import type { EngineMessage, EngineRequest } from '../shared/engine.js';
import { type Engine, startEngine } from './engine.js';

/** Der Hilfsprozess: Er startet den Kern und spricht mit dem Hauptprozess. */
const { parentPort } = process;
let engine: Promise<Engine> | null = null;

// Einlesen und Klanganalyse dürfen das Fenster nie ausbremsen. `ffmpeg` erbt das.
os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);

function send(message: EngineMessage): void {
  parentPort.postMessage(message);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function stop(): Promise<void> {
  try {
    await (await engine)?.close();
  } finally {
    process.exit(0);
  }
}

async function handle(request: EngineRequest): Promise<void> {
  if (request.type === 'start') {
    engine = startEngine(
      request.options,
      (status) => {
        send({ type: 'status', status });
      },
      () => {
        send({ type: 'restarting' });
        void stop();
      },
    );
    try {
      const { origin, token } = await engine;
      send({ type: 'ready', origin, token });
    } catch (error) {
      // Der Hauptprozess bemerkt das Ende und versucht es noch einmal.
      console.error('Sonora startet nicht:', error);
      process.exit(1);
    }
    return;
  }
  if (request.type === 'close') {
    await stop();
    return;
  }
  const { id, name, argument = '' } = request;
  try {
    const running = await engine;
    if (!running) return;
    send({ type: 'answer', id, value: await running.calls[name](argument) });
  } catch (error) {
    send({ type: 'problem', id, message: describe(error) });
  }
}

parentPort.on('message', ({ data }: { data: EngineRequest }) => {
  void handle(data).catch((error: unknown) => {
    console.error('Kern:', error);
  });
});
