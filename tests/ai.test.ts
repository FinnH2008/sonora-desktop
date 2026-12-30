import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AiQuestion } from '@sonora/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Llama } from '../src/main/ai/llama.js';
import { type AiChoice, OwnAi } from '../src/main/ai/own-ai.js';
import {
  downloadPinned,
  partialBytes,
} from '../src/main/ai/pinned-download.js';
import { AI_SOURCES, type AiSources } from '../src/main/ai/sources.js';
import { unzip } from '../src/main/ai/unzip.js';
import { AI_MODELS, findAiModel, fitOf } from '../src/shared/ai.js';
import { Desktop } from '../src/main/desktop.js';
import { SettingsStore } from '../src/main/settings.js';
import type { DesktopState } from '../src/shared/state.js';
import { fakeEngine, type FakeEngine } from './ai/fake-engine.js';
import { FileHost } from './ai/file-host.js';
import { zip } from './ai/zip.js';
import { FakeSonora } from './fake-sonora.js';

const GB = 2 ** 30;
const never = new AbortController().signal;

let directory: string;
let host: FileHost;

beforeEach(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sonora-ki-'));
  host = new FileHost();
  await host.start();
});
afterEach(() => {
  host.close();
  fs.rmSync(directory, { recursive: true, force: true });
});

const QUESTION: AiQuestion = {
  id: 'f1',
  messages: [{ role: 'user', content: 'ruhiger bitte' }],
  schema: {
    type: 'object',
    properties: { name: { type: 'string' }, changes: { type: 'array' } },
  },
  temperature: 0.2,
  maxTokens: 100,
};

describe('Große Dateien laden', () => {
  const content = Buffer.from('sonora'.repeat(20_000));
  const load = (
    pinned: Parameters<typeof downloadPinned>[0],
    target: string,
    more: Partial<Parameters<typeof downloadPinned>[2]> = {},
  ) =>
    downloadPinned(pinned, target, {
      fetch,
      signal: never,
      onProgress: () => undefined,
      retryAfterMs: [5, 5, 5],
      ...more,
    });

  it('macht nach einem Abriss da weiter, wo es aufgehört hat', async () => {
    const pinned = host.put('modell.gguf', content);
    const target = path.join(directory, 'modell.gguf');
    host.cuts = 2;
    let received = 0;
    await load(pinned, target, {
      onProgress: (_loaded, part) => {
        received += part;
      },
    });
    expect(fs.readFileSync(target).equals(content)).toBe(true);
    expect(host.ranges).toHaveLength(3);
    expect(host.ranges[0]).toBeNull();
    expect(host.ranges[2]).toMatch(/^bytes=\d+-$/);
    // Nichts kam doppelt.
    expect(received).toBe(content.length);
    expect(await partialBytes(target)).toBe(0);
  });

  it('gibt eine veränderte Datei nicht heraus', async () => {
    const pinned = host.put('modell.gguf', content);
    host.files.set('/modell.gguf', Buffer.from('x'.repeat(content.length)));
    const target = path.join(directory, 'modell.gguf');
    await expect(load(pinned, target)).rejects.toThrow('beschädigt');
    expect(fs.readdirSync(directory)).toEqual([]);
    expect(host.ranges).toHaveLength(2);
  });

  it('gibt nach einer Weile auf und behält, was da ist', async () => {
    const pinned = host.put('modell.gguf', content);
    const target = path.join(directory, 'modell.gguf');
    host.cuts = 1;
    await load(pinned, target, {
      fetch: (url, init) => {
        if (host.ranges.length > 0) return Promise.reject(new TypeError());
        return fetch(url, init);
      },
    }).catch((error: unknown) => {
      expect(String(error)).toContain('abgerissen');
    });
    expect(fs.existsSync(target)).toBe(false);
    expect(await partialBytes(target)).toBeGreaterThan(1000);
  });
});

describe('Engine auspacken', () => {
  it('stellt Ordner und Dateien wieder her', async () => {
    const archive = path.join(directory, 'a.zip');
    fs.writeFileSync(
      archive,
      zip({ 'llama-server.exe': 'Programm', 'lib/ggml.dll': 'x'.repeat(5000) }),
    );
    const folder = path.join(directory, 'aus');
    await unzip(archive, folder);
    expect(fs.readFileSync(path.join(folder, 'llama-server.exe'), 'utf8')).toBe(
      'Programm',
    );
    expect(fs.statSync(path.join(folder, 'lib/ggml.dll')).size).toBe(5000);
  });

  it('schreibt nie außerhalb des Ordners', async () => {
    const archive = path.join(directory, 'a.zip');
    fs.writeFileSync(archive, zip({ '../boese.txt': 'raus' }));
    await expect(unzip(archive, path.join(directory, 'aus'))).rejects.toThrow(
      'Unerlaubter Name',
    );
    expect(fs.existsSync(path.join(directory, 'boese.txt'))).toBe(false);
  });
});

describe('Modell starten und fragen', () => {
  const create = (engine: FakeEngine, restAfterMs?: number) =>
    new Llama({
      launch: engine.launch(null),
      fetch,
      onChange: () => undefined,
      ...(restAfterMs === undefined ? {} : { restAfterMs }),
    });

  it('startet einmal für mehrere Fragen und ruht danach', async () => {
    const engine = fakeEngine();
    const llama = create(engine, 60);
    const answers = await Promise.all([
      llama.ask('a.gguf', QUESTION, never),
      llama.ask('a.gguf', QUESTION, never),
    ]);
    expect(answers.map((answer) => JSON.parse(answer) as unknown)).toEqual([
      { name: 'Testlauf', changes: ['calmer'] },
      { name: 'Testlauf', changes: ['calmer'] },
    ]);
    expect(engine.starts).toHaveLength(1);
    expect(engine.starts[0]?.args).toEqual(
      expect.arrayContaining(['--model', 'a.gguf', '--host', '127.0.0.1']),
    );
    expect(llama.mind).toBe('awake');
    await vi.waitFor(() => {
      expect(llama.mind).toBe('asleep');
      expect(engine.alive).toBe(0);
    });
  });

  it('nimmt den Prozessor, wenn die Grafikkarte abstürzt', async () => {
    const engine = fakeEngine({ FAKE_LLAMA_GPU: 'broken' });
    const llama = create(engine);
    await llama.wake('a.gguf');
    expect(llama.mind).toBe('awake');
    expect(engine.starts.map(({ args }) => args.includes('--device'))).toEqual([
      false,
      true,
    ]);
    llama.close();
  });

  it('wechselt das Modell und räumt das alte weg', async () => {
    const engine = fakeEngine();
    const llama = create(engine);
    await llama.wake('a.gguf');
    await llama.wake('b.gguf');
    expect(engine.starts).toHaveLength(2);
    await vi.waitFor(() => {
      expect(engine.alive).toBe(1);
    });
    llama.close();
    await vi.waitFor(() => {
      expect(engine.alive).toBe(0);
    });
  });
});

describe('Modelle verwalten', () => {
  let engine: FakeEngine;
  let choice: AiChoice;
  let sources: AiSources;
  let ai: OwnAi;
  let runtime: string | null;

  const open = (memoryBytes = 16 * GB) =>
    new OwnAi({
      directory: path.join(directory, 'ki'),
      sources,
      memoryBytes,
      fetch,
      hasOwnEngine: false,
      runtime,
      launch: engine.launch,
      read: () => choice,
      write: (change) => {
        choice = { ...choice, ...change };
      },
      onChange: () => undefined,
    });

  beforeEach(() => {
    engine = fakeEngine();
    runtime = null;
    choice = { place: 'server', model: 'gemma-e2b', loading: null };
    const model = (name: string) => host.put(name, Buffer.alloc(60_000, name));
    sources = {
      engine: {
        ...host.put('engine.zip', zip({ 'llama-server.exe': 'Programm' })),
        version: 'b1',
      },
      models: {
        'qwen-4b': model('qwen'),
        'gemma-e2b': model('e2b'),
        'gemma-e4b': model('e4b'),
        'gemma-12b': model('12b'),
      },
    };
    ai = open();
  });
  afterEach(() => {
    ai.close();
  });

  it('holt Engine und Modell und macht es gleich wach', async () => {
    await ai.ready;
    expect(ai.status.enabled).toBe(false);
    expect(() => {
      ai.assertReady();
    }).toThrow('noch keine KI');
    await ai.use('gemma-e2b');
    expect(choice).toMatchObject({ place: 'here', loading: 'gemma-e2b' });
    await vi.waitFor(() => {
      expect(ai.state.mind).toBe('awake');
    }, 5000);
    expect(ai.state).toMatchObject({
      place: 'here',
      model: 'gemma-e2b',
      installed: ['gemma-e2b'],
      download: null,
      problem: null,
    });
    expect(choice.loading).toBeNull();
    expect(engine.starts[0]?.program).toBe(
      path.join(directory, 'ki/engine/b1/llama-server.exe'),
    );
    expect(ai.status).toMatchObject({
      enabled: true,
      model: 'Gemma 4 E2B auf diesem PC',
    });
    expect(JSON.parse(await ai.ask(QUESTION, never))).toMatchObject({
      changes: ['calmer'],
    });
  });

  it('legt der Engine die Laufzeit bei und lässt anderes weg', async () => {
    ai.close();
    runtime = path.join(directory, 'vcruntime');
    fs.mkdirSync(runtime);
    fs.writeFileSync(path.join(runtime, 'msvcp140.dll'), 'neu');
    sources.engine = {
      ...host.put(
        'voll.zip',
        zip({
          'llama-server.exe': 'Programm',
          'llama-bench.exe': 'unnötig',
          'msvcp140.dll': 'alt',
        }),
      ),
      version: 'b1',
    };
    ai = open();
    await ai.use('gemma-e2b');
    await vi.waitFor(() => {
      expect(ai.state.installed).toEqual(['gemma-e2b']);
    }, 5000);
    const folder = path.join(directory, 'ki/engine/b1');
    expect(fs.readdirSync(folder).sort()).toEqual([
      'llama-server.exe',
      'msvcp140.dll',
    ]);
    expect(fs.readFileSync(path.join(folder, 'msvcp140.dll'), 'utf8')).toBe(
      'neu',
    );
  });

  it('hält an und lädt nach einem Neustart weiter', async () => {
    host.pauseMs = 25;
    await ai.use('qwen-4b');
    await vi.waitFor(() => {
      expect(ai.state.download?.loaded).toBeGreaterThan(20_000);
    }, 5000);
    expect(ai.status).toMatchObject({ enabled: true });
    expect(ai.status.download?.percent).toBeGreaterThan(10);
    ai.close();
    expect(choice.loading).toBe('qwen-4b');

    host.pauseMs = 0;
    ai = open();
    await vi.waitFor(() => {
      expect(ai.state.installed).toEqual(['qwen-4b']);
    }, 5000);
    expect(host.ranges.at(-1)).toMatch(/^bytes=\d{4,}-$/);
  });

  it('antwortet mit dem alten Modell, bis das neue da ist', async () => {
    await ai.use('gemma-e2b');
    await vi.waitFor(() => {
      expect(ai.state.installed).toEqual(['gemma-e2b']);
    }, 5000);
    host.pauseMs = 25;
    await ai.use('gemma-e4b');
    await vi.waitFor(() => {
      expect(ai.state.download?.model).toBe('gemma-e4b');
      expect(ai.state.download?.loaded).toBeGreaterThan(0);
    }, 5000);
    expect(ai.state.model).toBe('gemma-e2b');
    expect(ai.status).toMatchObject({ enabled: true, download: null });
    ai.pause();
    await vi.waitFor(() => {
      expect(ai.state.download).toBeNull();
    });
    expect(ai.state.problem).toBeNull();
    expect(ai.state.begun['gemma-e4b']).toBeGreaterThan(0);

    host.pauseMs = 0;
    await ai.use('gemma-e4b');
    await vi.waitFor(() => {
      expect(ai.state.model).toBe('gemma-e4b');
    }, 5000);
    await ai.remove('gemma-e4b');
    expect(ai.state).toMatchObject({
      model: 'gemma-e2b',
      installed: ['gemma-e2b'],
      begun: {},
    });
  });

  it('holt nach einem Update der App nur die neue Engine', async () => {
    await ai.use('gemma-e2b');
    await vi.waitFor(() => {
      expect(ai.state.installed).toEqual(['gemma-e2b']);
    }, 5000);
    ai.close();
    host.ranges.length = 0;
    sources = {
      ...sources,
      engine: {
        ...host.put('engine2.zip', zip({ 'llama-server.exe': 'Neu' })),
        version: 'b2',
      },
    };
    ai = open();
    await vi.waitFor(() => {
      expect(ai.state.installed).toEqual(['gemma-e2b']);
    }, 5000);
    expect(host.ranges).toHaveLength(1);
    expect(fs.readdirSync(path.join(directory, 'ki/engine'))).toEqual(['b2']);
  });

  it('lässt die Finger von Modellen, die zu groß sind', async () => {
    ai.close();
    ai = open(8 * GB);
    await expect(ai.use('gemma-12b')).rejects.toThrow('Arbeitsspeicher');
    expect(choice.place).toBe('server');
    expect(fitOf(findAiModel('gemma-e2b'), 8 * GB)).toBe('tight');
    expect(fitOf(findAiModel('gemma-e4b'), 32 * GB)).toBe('good');
  });

  it('nennt überall dieselben Größen und feste Prüfsummen', () => {
    for (const { id, bytes } of AI_MODELS) {
      expect(AI_SOURCES.models[id].bytes, id).toBe(bytes);
    }
    for (const file of [
      AI_SOURCES.engine,
      ...Object.values(AI_SOURCES.models),
    ]) {
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(file.bytes).toBeGreaterThan(1_000_000);
      expect(file.url).toMatch(
        /^https:\/\/(?:github\.com|huggingface\.co)\/[\w./-]+$/,
      );
    }
  });
});

describe('Der Server fragt, dieser PC antwortet', () => {
  let desktop: Desktop;
  let server: FakeSonora;
  let engine: FakeEngine;

  const ask = (route: string, body?: unknown) =>
    desktop.handle(
      new Request(
        `http://app${route}`,
        body === undefined
          ? {}
          : { method: 'POST', body: JSON.stringify(body) },
      ),
    );

  beforeEach(async () => {
    engine = fakeEngine();
    server = new FakeSonora();
    const data = path.join(directory, 'app');
    fs.mkdirSync(path.join(data, 'ki/models'), { recursive: true });
    fs.writeFileSync(path.join(data, 'ki/models/gemma-e2b.gguf'), 'Modell');
    const answers: { path: string; body: unknown }[] = [];
    const sonora: typeof server.fetch = async (input, init = {}) => {
      const { pathname, hostname } = new URL(input);
      if (hostname === '127.0.0.1') return fetch(input, init);
      if (!pathname.startsWith('/api/v1/ai-playlists/')) {
        return server.fetch(input, init);
      }
      const body: unknown = init.body
        ? JSON.parse(await new Response(init.body).text())
        : null;
      answers.push({ path: pathname, body });
      if (pathname.endsWith('/status')) {
        return Response.json({
          enabled: false,
          model: 'gemma4:e2b',
          wish: { phase: 'reading' },
        });
      }
      if (pathname.endsWith('/f2/answer')) {
        return Response.json({ tracks: ['t1'], answers });
      }
      const id = pathname.endsWith('/f1/answer') ? 'f2' : 'f1';
      return Response.json({ question: { ...QUESTION, id } });
    };
    desktop = new Desktop(
      data,
      new SettingsStore(path.join(data, 'settings.json')),
      {
        version: '1.0.0',
        userName: 'Mia',
        deviceName: 'Arbeitszimmer',
        pickFolder: () => Promise.resolve(null),
        launchEngine: () => {
          throw new Error('Hier gibt es einen Server.');
        },
        fetch: sonora,
        seal: () => null,
        unseal: () => null,
        applySettings: () => undefined,
        onPlayer: () => undefined,
        onTheme: () => undefined,
        onState: () => undefined,
        update: null,
        toggleMini: () => undefined,
        showMain: () => undefined,
        launchBurner: null,
        musicDirectory: '/nirgends',
        lookup: { musicBrainz: 'http://mb', coverArt: 'http://art' },
        ai: {
          launch: (program) => engine.launch(program),
          sources: AI_SOURCES,
          memoryBytes: 16 * GB,
          hasOwnEngine: true,
          runtime: null,
        },
        ffmpeg: 'ffmpeg',
        onDisc: () => undefined,
        printSleeve: () => Promise.resolve(),
      },
    );
    await ask('/__desktop/connect', { address: 'musik.test' });
    await ask('/api/auth/login', { username: 'mia', password: 'x' });
  });
  afterEach(() => desktop.close());

  it('lässt den Server in Ruhe, solange er denken soll', async () => {
    const status = await (await ask('/api/v1/ai-playlists/status')).json();
    expect(status).toMatchObject({ enabled: false, model: 'gemma4:e2b' });
  });

  it('beantwortet alle Fragen und gibt am Ende die Titel zurück', async () => {
    const state = (await (
      await ask('/__desktop/ai/place', { place: 'here' })
    ).json()) as DesktopState;
    expect(state.ai).toMatchObject({ place: 'here' });
    const status = await (await ask('/api/v1/ai-playlists/status')).json();
    expect(status).toMatchObject({
      enabled: true,
      model: 'Gemma 4 E2B auf diesem PC',
      wish: { phase: 'reading' },
    });
    const response = await ask('/api/v1/ai-playlists/refine', {
      message: 'ruhiger bitte',
      trackIds: ['t1'],
    });
    expect(response.status).toBe(200);
    const { tracks, answers } = (await response.json()) as {
      tracks: string[];
      answers: { path: string; body: Record<string, unknown> }[];
    };
    expect(tracks).toEqual(['t1']);
    expect(answers.slice(-3)).toEqual([
      {
        path: '/api/v1/ai-playlists/refine',
        body: { message: 'ruhiger bitte', trackIds: ['t1'], engine: 'client' },
      },
      ...['f1', 'f2'].map((id) => ({
        path: `/api/v1/ai-playlists/questions/${id}/answer`,
        body: {
          content: JSON.stringify({ name: 'Testlauf', changes: ['calmer'] }),
        },
      })),
    ]);
  });

  it('sagt dem Server Bescheid, wenn das Modell nicht startet', async () => {
    let starts = 0;
    engine.launch = () => (_args, _key, onExit) => {
      starts += 1;
      setTimeout(onExit, 5);
      return { kill: () => undefined };
    };
    await ask('/__desktop/ai/place', { place: 'here' });
    const response = await ask('/api/v1/ai-playlists/generate', {
      prompt: 'irgendwas',
    });
    const { answers } = (await response.json()) as {
      answers: { body: { problem?: string } }[];
    };
    expect(answers.at(-1)?.body.problem).toContain('ließ sich nicht starten');
    // Mit und ohne Grafikkarte, beim zweiten Mal gleich ohne.
    expect(starts).toBe(3);
    const status = await (await ask('/api/v1/ai-playlists/status')).json();
    expect(status).toMatchObject({
      enabled: true,
      problem: expect.stringContaining('ließ sich nicht starten') as string,
    });
  });

  it('erklärt, was fehlt, statt den Server zu fragen', async () => {
    await ask('/__desktop/ai/place', { place: 'here' });
    await ask('/__desktop/ai/remove', { model: 'gemma-e2b' });
    const response = await ask('/api/v1/ai-playlists/generate', {
      prompt: 'irgendwas',
    });
    expect(response.status).toBe(409);
    expect(await response.text()).toContain('noch keine KI');
  });
});
