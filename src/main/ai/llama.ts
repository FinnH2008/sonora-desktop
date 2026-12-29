import { randomBytes } from 'node:crypto';
import net from 'node:net';
import type { AiQuestion } from '@sonora/core';
import type { AiMind } from '../../shared/ai.js';
import { DesktopError } from '../errors.js';
import type { FetchLike } from '../server-link.js';

export interface LlamaProcess {
  kill: () => void;
}

/** Startet `llama-server`; der Schlüssel geht nicht über die Befehlszeile. */
export type LaunchLlama = (
  args: string[],
  key: string,
  onExit: () => void,
) => LlamaProcess;

const CONTEXT = 8192;
/** Ein großes Modell von einer langsamen Platte braucht seine Zeit. */
const START_PATIENCE_MS = 4 * 60_000;
const ANSWER_PATIENCE_MS = 8 * 60_000;
/** Danach gibt das Modell den Speicher wieder frei. */
const REST_AFTER_MS = 10 * 60_000;
const LOOK_EVERY_MS = 200;

interface Running {
  origin: string;
  key: string;
  process: LlamaProcess;
  isGone: boolean;
}

/** Ein Modell im Speicher oder auf dem Weg dorthin. */
interface Session {
  modelFile: string;
  /** Fehlt, solange noch nichts gestartet ist. */
  running: Running | null;
  ready: Promise<Running>;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => {
        resolve(typeof address === 'object' && address ? address.port : 0);
      });
    });
  });
}

const sleep = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const startFailed = () =>
  new DesktopError(
    'AI_START',
    'Das Modell ließ sich nicht starten. Vielleicht ist gerade zu wenig Speicher frei. Schließ andere Programme oder nimm ein kleineres.',
    503,
  );

function readContent(body: unknown): string | null {
  const { choices } = body as {
    choices?: { message?: { content?: unknown } }[];
  };
  const content = choices?.[0]?.message?.content;
  return typeof content === 'string' && content !== '' ? content : null;
}

/** Ein Sprachmodell auf diesem Rechner, das nur läuft, wenn es gebraucht wird. */
export class Llama {
  mind: AiMind = 'asleep';
  private session: Session | null = null;
  private restTimer: NodeJS.Timeout | null = null;
  private busy = 0;
  /** Stürzt die Grafikkarte ab, rechnet bis zum Neustart der Prozessor. */
  private isWithoutGpu = false;
  private isClosed = false;

  constructor(
    private readonly options: {
      launch: LaunchLlama;
      fetch: FetchLike;
      onChange: () => void;
      restAfterMs?: number;
    },
  ) {}

  /** Holt das Modell in den Speicher, falls es dort noch nicht ist. */
  async wake(modelFile: string): Promise<void> {
    await this.run(modelFile);
    this.restLater();
  }

  async ask(
    modelFile: string,
    question: AiQuestion,
    signal: AbortSignal,
  ): Promise<string> {
    this.busy += 1;
    this.stopResting();
    try {
      const running = await this.run(modelFile);
      this.setMind('thinking');
      return await this.send(running, question, signal);
    } finally {
      this.busy -= 1;
      if (this.busy === 0) {
        if (this.session) this.setMind('awake');
        this.restLater();
      }
    }
  }

  /** Gibt den Speicher frei. */
  rest(): void {
    this.stopResting();
    const running = this.session?.running;
    this.session = null;
    if (running && !running.isGone) running.process.kill();
    this.setMind('asleep');
  }

  close(): void {
    this.isClosed = true;
    this.rest();
  }

  private setMind(mind: AiMind): void {
    if (this.mind === mind) return;
    this.mind = mind;
    if (!this.isClosed) this.options.onChange();
  }

  private stopResting(): void {
    if (this.restTimer) clearTimeout(this.restTimer);
    this.restTimer = null;
  }

  private restLater(): void {
    this.stopResting();
    if (this.busy > 0 || !this.session) return;
    this.restTimer = setTimeout(() => {
      this.rest();
    }, this.options.restAfterMs ?? REST_AFTER_MS);
    this.restTimer.unref();
  }

  private run(modelFile: string): Promise<Running> {
    if (this.session?.modelFile === modelFile) return this.session.ready;
    this.rest();
    this.setMind('waking');
    const session: Session = {
      modelFile,
      running: null,
      ready: Promise.resolve().then(() => this.start(session)),
    };
    this.session = session;
    session.ready.then(
      () => {
        if (this.session === session && this.mind === 'waking') {
          this.setMind('awake');
        }
      },
      () => {
        if (this.session === session) this.rest();
      },
    );
    return session.ready;
  }

  private async start(session: Session): Promise<Running> {
    try {
      return await this.launch(session);
    } catch (error) {
      if (this.isWithoutGpu || this.session !== session) throw error;
    }
    // Manche Grafiktreiber kommen mit dem Modell nicht zurecht.
    this.isWithoutGpu = true;
    session.running?.process.kill();
    return this.launch(session);
  }

  private async launch(session: Session): Promise<Running> {
    const port = String(await freePort());
    if (this.session !== session) throw startFailed();
    const key = randomBytes(24).toString('hex');
    const running: Running = {
      origin: `http://127.0.0.1:${port}`,
      key,
      isGone: false,
      process: this.options.launch(
        [
          ...['--model', session.modelFile],
          ...['--host', '127.0.0.1', '--port', port],
          ...['--ctx-size', String(CONTEXT), '--parallel', '1'],
          ...['--jinja', '--no-webui', '--offline'],
          ...(this.isWithoutGpu ? ['--device', 'none'] : []),
        ],
        key,
        () => {
          running.isGone = true;
          // Beim Hochfahren kümmert sich `start` darum.
          if (this.session !== session || this.mind === 'waking') return;
          this.session = null;
          this.setMind('asleep');
        },
      ),
    };
    session.running = running;
    await this.waitFor(running);
    return running;
  }

  private async waitFor(running: Running): Promise<void> {
    const end = Date.now() + START_PATIENCE_MS;
    while (Date.now() < end && !running.isGone) {
      const isUp = await this.options
        .fetch(`${running.origin}/health`, {
          credentials: 'omit',
          signal: AbortSignal.timeout(2000),
        })
        .then(async (response) => {
          await response.body?.cancel();
          return response.ok;
        })
        .catch(() => false);
      if (isUp) return;
      await sleep(LOOK_EVERY_MS);
    }
    throw startFailed();
  }

  private async send(
    { origin, key }: Running,
    question: AiQuestion,
    signal: AbortSignal,
  ): Promise<string> {
    const { messages, schema, temperature, maxTokens } = question;
    let response: Response;
    try {
      response = await this.options.fetch(`${origin}/v1/chat/completions`, {
        method: 'POST',
        credentials: 'omit',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          messages,
          temperature,
          max_tokens: maxTokens,
          // Erst laut nachzudenken würde ohne Grafikkarte Minuten dauern.
          reasoning_effort: 'none',
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'antwort', schema },
          },
        }),
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(ANSWER_PATIENCE_MS),
        ]),
      });
      const content = response.ok ? readContent(await response.json()) : null;
      if (content !== null) return content;
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      if (signal.aborted) throw error;
      throw new DesktopError(
        'AI_ANSWER',
        error instanceof Error && error.name === 'TimeoutError'
          ? 'Das Modell braucht auf diesem PC zu lange. Mit einem kleineren geht es schneller.'
          : 'Die KI auf diesem PC ist mitten in der Antwort ausgestiegen. Versuch es noch einmal.',
        503,
        { cause: error },
      );
    }
    throw new DesktopError(
      'AI_ANSWER',
      'Die KI auf diesem PC hat keine brauchbare Antwort gegeben. Versuch es noch einmal.',
      503,
    );
  }
}
