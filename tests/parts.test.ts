import { APP_VERSION, type Track } from '@sonora/core';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { neighbours } from '../src/main/discovery.js';
import { streamQuery } from '../src/main/downloads.js';
import { parseRange } from '../src/main/http.js';
import { candidateOrigins } from '../src/main/server-link.js';
import { readNotes } from '../src/main/updater.js';
import { NEWS } from '../vendor/sonora/web/src/features/news/news.js';
import {
  newestVersion,
  recordsFor,
} from '../vendor/sonora/web/src/features/news/news-model.js';

describe('Adressen', () => {
  it('probiert im Heimnetz den üblichen Port zuerst', () => {
    expect(candidateOrigins('192.168.1.20')[0]).toBe(
      'http://192.168.1.20:3000',
    );
    expect(candidateOrigins('nas:8080')).toEqual([
      'http://nas:8080',
      'https://nas:8080',
    ]);
  });

  it('versucht es im Internet zuerst verschlüsselt', () => {
    expect(candidateOrigins('musik.example.de')[0]).toBe(
      'https://musik.example.de',
    );
  });

  it('nimmt nur Webadressen und lässt Pfade weg', () => {
    expect(candidateOrigins('http://nas:3000/#/albums')).toEqual([
      'http://nas:3000',
      'https://nas:3000',
    ]);
    expect(candidateOrigins('file:///etc/passwd')).toEqual([]);
    expect(candidateOrigins('   ')).toEqual([]);
  });
});

describe('Teilabrufe', () => {
  it('versteht Anfang, Ende und Rest', () => {
    expect(parseRange('bytes=0-', 10)).toEqual({ start: 0, end: 9 });
    expect(parseRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 });
    expect(parseRange('bytes=5-99', 10)).toEqual({ start: 5, end: 9 });
    expect(parseRange('bytes=10-', 10)).toBe('invalid');
    expect(parseRange(null, 10)).toBeNull();
  });
});

describe('Qualität', () => {
  const track = (patch: Partial<Track>) =>
    ({
      codec: 'flac',
      container: 'FLAC',
      filePath: '/music/a.flac',
      bitrateKbps: 900,
      ...patch,
    }) as Track;

  it('nimmt das Original, wenn die App es abspielen kann', () => {
    expect(streamQuery(track({}), 'original')).toContain('format=raw');
    expect(
      streamQuery(
        track({ codec: 'aac', container: 'ALAC', filePath: '/m/a.m4a' }),
        'original',
      ),
    ).toContain('format=aac');
  });

  it('packt nur, was sich lohnt', () => {
    expect(streamQuery(track({}), 'compact')).toContain('format=opus');
    expect(
      streamQuery(track({ codec: 'mp3', bitrateKbps: 128 }), 'compact'),
    ).toContain('format=raw');
  });
});

describe('Suche im Heimnetz', () => {
  it('bleibt in privaten Netzen', () => {
    const address = (value: string, internal = false) => [
      { family: 'IPv4', internal, address: value } as never,
    ];
    const hosts = neighbours({
      lan: address('192.168.7.4'),
      internet: address('8.8.4.4'),
      lo: address('127.0.0.1', true),
    });
    expect(hosts).toHaveLength(254);
    expect(hosts[0]).toBe('192.168.7.1');
  });
});

describe('Auftakt', () => {
  it('zeigt dieselbe Platte wie die Weboberfläche', () => {
    const curtain = (file: string) =>
      /<div id="start"[\s\S]*?<\/p>\s*<\/div>/.exec(
        fs.readFileSync(path.join(import.meta.dirname, '..', file), 'utf8'),
      )?.[0];
    expect(curtain('ui.html')).toBeDefined();
    expect(curtain('ui.html')).toBe(curtain('vendor/sonora/web/index.html'));
  });
});

describe('Neuigkeiten', () => {
  const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8')) as {
    version: string;
  };

  it('gibt es zu jeder Version, in der App und zum Update', () => {
    expect(version).toBe(APP_VERSION);
    for (const isAdmin of [true, false]) {
      expect(
        newestVersion(recordsFor(NEWS, { isDesktop: true, isAdmin })),
      ).toBe(version);
    }
    const notes = execFileSync(
      process.execPath,
      ['scripts/release-notes.mjs', version],
      { encoding: 'utf8' },
    );
    expect(readNotes(notes).length).toBeGreaterThan(0);
    expect(notes).not.toContain('## ');
  });
});
