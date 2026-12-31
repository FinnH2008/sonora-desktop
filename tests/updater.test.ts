import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installUpdate,
  isNewer,
  readNotes,
  readOffer,
  Updater,
} from '../src/main/updater.js';

const EXE = new TextEncoder().encode('MZ neue Fassung');
const sha = (data: Uint8Array) =>
  createHash('sha256').update(data).digest('hex');

let directory: string;
let release: Record<string, unknown>;
let served: Uint8Array<ArrayBuffer>;
let requests: string[];

function makeRelease(version: string, digest = `sha256:${sha(EXE)}`) {
  const asset = (name: string) => ({
    name,
    state: 'uploaded',
    size: EXE.byteLength,
    digest,
    browser_download_url: `https://github.test/${name}`,
  });
  return {
    tag_name: `v${version}`,
    body: '# Neu\n\n- **Schneller** als `vorher`\n- Siehe [hier](https://x.test)\nText',
    assets: [
      asset(`Sonora-Setup-${version}.exe`),
      asset(`Sonora-Tragbar-${version}.exe`),
    ],
  };
}

function updater(version = '1.1.0') {
  return new Updater({
    version,
    kind: 'setup',
    directory: path.join(directory, 'updates'),
    feed: 'https://github.test/latest',
    isAutomatic: () => true,
    onChange: () => undefined,
    fetch: (url) => {
      requests.push(url);
      return Promise.resolve(
        url.endsWith('/latest') ? Response.json(release) : new Response(served),
      );
    },
  });
}

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sonora-update-'));
  release = makeRelease('1.2.0');
  served = EXE;
  requests = [];
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(directory, { recursive: true, force: true });
});

describe('Neue Fassungen', () => {
  it('vergleicht Versionen als Zahlen', () => {
    expect(isNewer('1.10.0', '1.9.9')).toBe(true);
    expect(isNewer('2.0.0', '1.99.0')).toBe(true);
    expect(isNewer('1.1.0', '1.1.0')).toBe(false);
    expect(isNewer('1.0.9', '1.1.0')).toBe(false);
    expect(isNewer('1.2.0-beta', '1.1.0')).toBe(false);
  });

  it('nimmt nur die passende Datei mit Prüfsumme', () => {
    expect(readOffer(release, 'setup')?.url).toContain('Setup-1.2.0');
    expect(readOffer(release, 'portable')?.url).toContain('Tragbar-1.2.0');
    expect(
      readOffer({ ...release, tag_name: 'V1.2.0' }, 'setup')?.version,
    ).toBe('1.2.0');
    // Gerade erst angelegt: Die Dateien kommen später.
    expect(readOffer({ ...release, assets: [] }, 'setup')).toBeNull();
    expect(readOffer(makeRelease('1.2.0', ''), 'setup')).toBeNull();
  });

  it('zeigt die Punkte aus dem Änderungstext', () => {
    expect(readNotes(String(release.body))).toEqual([
      'Schneller als vorher',
      'Siehe hier',
    ]);
  });

  it('lädt, prüft und lädt kein zweites Mal', async () => {
    const first = updater();
    await first.look();
    expect(first.state).toMatchObject({ status: 'ready', version: '1.2.0' });
    expect(fs.readFileSync(first.readyFile ?? '')).toEqual(Buffer.from(EXE));
    await first.look();
    // Nach einem Neustart liegt die Datei noch da.
    const second = updater();
    await second.look();
    expect(second.state.status).toBe('ready');
    expect(requests.filter((url) => url.endsWith('.exe'))).toHaveLength(1);
  });

  it('verwirft eine veränderte Datei', async () => {
    served = new TextEncoder().encode('MZ etwas anderes');
    const active = updater();
    await active.look();
    expect(active.state.status).toBe('failed');
    expect(active.state.problem).toContain('beschädigt');
    expect(active.readyFile).toBeNull();
    expect(fs.readdirSync(path.join(directory, 'updates'))).toEqual([]);
  });

  it('räumt nach dem Einspielen auf', async () => {
    await updater().look();
    const after = updater('1.2.0');
    await after.look();
    expect(after.state.status).toBe('current');
    expect(fs.existsSync(path.join(directory, 'updates'))).toBe(false);
  });

  it('lässt sich beliebig oft von Hand anstoßen', async () => {
    release = makeRelease('1.1.0');
    const same = updater();
    await same.look();
    const first = same.state.checkedAt ?? 0;
    expect(first).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await same.look();
    expect(same.state.status).toBe('current');
    expect(same.state.checkedAt).toBeGreaterThan(first);
    expect(requests).toHaveLength(2);
  });
});

describe('Einspielen', () => {
  it('ruft den Installer still auf und startet nur auf Wunsch neu', () => {
    const launch = vi.fn();
    const base = {
      kind: 'setup',
      file: 'neu.exe',
      portableFile: null,
    } as const;
    installUpdate({ ...base, restart: false, launch });
    installUpdate({ ...base, restart: true, launch });
    expect(launch.mock.calls).toEqual([
      ['neu.exe', ['/S', '--updated']],
      ['neu.exe', ['/S', '--updated', '--force-run']],
    ]);
  });

  it('tauscht die tragbare Datei an ihrem Platz aus', () => {
    const portableFile = path.join(directory, 'Sonora.exe');
    const file = path.join(directory, 'neu.exe');
    fs.writeFileSync(portableFile, 'alt');
    fs.writeFileSync(file, 'neu');
    const launch = vi.fn();
    installUpdate({
      kind: 'portable',
      file,
      portableFile,
      restart: true,
      launch,
    });
    expect(fs.readFileSync(portableFile, 'utf8')).toBe('neu');
    expect(launch).toHaveBeenCalledWith(portableFile, []);
  });

  it('stellt die tragbare Datei wieder her, wenn das Kopieren scheitert', () => {
    const portableFile = path.join(directory, 'Sonora.exe');
    fs.writeFileSync(portableFile, 'alt');
    expect(() => {
      installUpdate({
        kind: 'portable',
        file: path.join(directory, 'fehlt.exe'),
        portableFile,
        restart: true,
        launch: () => undefined,
      });
    }).toThrow();
    expect(fs.readFileSync(portableFile, 'utf8')).toBe('alt');
  });
});
