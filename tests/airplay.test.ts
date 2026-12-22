import { once } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mergeService,
  type SpeakerDevice,
} from '../src/main/airplay/devices.js';
import {
  type browse,
  decodeRecords,
  encodeQuery,
  type ServiceRecord,
} from '../src/main/airplay/mdns.js';
import { decodePlist, encodePlist } from '../src/main/airplay/plist.js';
import {
  type RememberedSpeaker,
  Speakers,
} from '../src/main/airplay/speakers.js';
import {
  AirPlayStream,
  type AudioPacket,
  type StreamPosition,
} from '../src/main/airplay/stream.js';
import { FakeSpeaker } from './fake-speaker.js';

const AP2_FEATURES = '0x405FCA00,0x1C340';

function noise(frames: number): Buffer {
  return Buffer.from(
    Array.from({ length: frames * 4 }, (_, i) => (i * 37 + (i >> 8)) & 0xff),
  );
}

describe('Suche im Heimnetz', () => {
  it('liest Antworten mit Verweisen und Umlauten', () => {
    const service = Buffer.from('\x05_raop\x04_tcp\x05local\x00', 'latin1');
    const instance = Buffer.concat([
      Buffer.from([Buffer.byteLength('0A0B0C0D0E0F@Küche 1.0')]),
      Buffer.from('0A0B0C0D0E0F@Küche 1.0'),
      Buffer.from([0xc0, 12]),
    ]);
    const head = Buffer.from([0, 0, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 0]);
    const record = Buffer.concat([
      service,
      Buffer.from([0, 12, 0, 1, 0, 0, 0, 9, 0, instance.length]),
      instance,
    ]);
    expect(decodeRecords(Buffer.concat([head, record]))).toEqual([
      {
        type: 'PTR',
        name: '_raop._tcp.local',
        target: '0A0B0C0D0E0F@Küche 1.0._raop._tcp.local',
      },
    ]);
  });

  it('übersteht beschädigte Antworten', () => {
    expect(decodeRecords(Buffer.from([1, 2, 3]))).toEqual([]);
    // Ein Name, der auf sich selbst verweist.
    expect(
      decodeRecords(
        Buffer.from([0, 0, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0xc0, 12, 0, 1]),
      ),
    ).toEqual([]);
  });

  it('fragt nach Geräten mit Punkt im Namen als ein Stück', () => {
    const query = encodeQuery([{ name: 'A@B 1.0._raop._tcp.local', type: 33 }]);
    expect(query.toString('latin1')).toContain('\x07A@B 1.0\x05_raop');
  });

  it('führt beide Meldungen eines Geräts zusammen', () => {
    const devices = new Map<string, SpeakerDevice>();
    mergeService(devices, {
      name: '0A0B0C0D0E0F@Bad._raop._tcp.local',
      host: 'bad.local',
      address: '10.0.0.9',
      port: 5000,
      txt: { et: '0,4', am: 'AudioAccessory5,1' },
    });
    mergeService(devices, {
      name: 'Bad._airplay._tcp.local',
      host: 'bad.local',
      address: '10.0.0.9',
      port: 7000,
      txt: { deviceid: '0A:0B:0C:0D:0E:0F', features: AP2_FEATURES },
    });
    expect([...devices.values()]).toEqual([
      {
        id: '0A0B0C0D0E0F',
        name: 'Bad',
        look: 'sonos-speaker',
        address: '10.0.0.9',
        raop: { port: 5000, needsAuthSetup: true },
        airplay2: { port: 7000 },
        needsPassword: false,
      },
    ]);
  });
});

it('schreibt und liest das Binärformat von Apple', () => {
  const value = {
    name: 'Küche',
    klein: 7,
    port: 51_121,
    gross: 262_144,
    riesig: 0x1_0000_0001,
    ja: true,
    nein: false,
    daten: Buffer.alloc(300, 5),
    liste: Array.from({ length: 20 }, (_, i) => i),
    innen: { leer: '' },
  };
  expect(decodePlist(encodePlist(value))).toEqual(value);
  expect(decodePlist(Buffer.alloc(60, 1))).toBeNull();
});

describe('Taktgeber', () => {
  const FRAMES = 2048;
  const BLOCK_MS = (FRAMES / 44_100) * 1000;

  function collect() {
    const packets: AudioPacket[] = [];
    const syncs: StreamPosition[] = [];
    const flushes: number[] = [];
    return {
      packets,
      syncs,
      flushes,
      sendAudio: (packet: AudioPacket) => packets.push(packet),
      sendSync: (position: StreamPosition) => syncs.push(position),
      flush: ({ sequence }: { sequence: number }) => flushes.push(sequence),
    };
  }

  it('hält Ton und Uhrzeit beieinander, auch wenn die Quelle langsamer läuft', () => {
    let now = 1000;
    const stream = new AirPlayStream(() => now);
    const sink = collect();
    stream.add(sink);
    // 15 Minuten, 300 Millionstel zu langsam: sonst 270 ms Abstand am Ende.
    const step = BLOCK_MS * 1.0003;
    for (let time = 0; time < 900_000; time += step) {
      now += step;
      stream.push(Buffer.alloc(FRAMES * 4));
    }
    const last = sink.packets.at(-1);
    const sync = sink.syncs.at(-1);
    if (!last || !sync) throw new Error('nichts gesendet');
    const behind =
      sync.timestamp - last.timestamp + ((now - sync.atMs) * 44_100) / 1000;
    expect(Math.abs(behind / 44.1)).toBeLessThan(60);
    expect(sink.flushes).toEqual([]);
    expect(sink.packets.length).toBeGreaterThan(100_000);
  });

  it('setzt nach dem Ruhezustand neu an', () => {
    let now = 1000;
    const stream = new AirPlayStream(() => now);
    const sink = collect();
    stream.add(sink);
    stream.push(noise(FRAMES));
    now += 60_000;
    stream.push(noise(FRAMES));
    expect(sink.flushes).toHaveLength(1);
    expect(sink.syncs.at(-1)?.atMs).toBe(now);
  });

  it('verschluckt nach einer Pause die Reste aus der Aufnahme', () => {
    let now = 1000;
    const stream = new AirPlayStream(() => now);
    const sink = collect();
    stream.add(sink);
    stream.push(noise(FRAMES));
    stream.flush();
    const before = sink.packets.length;
    now += BLOCK_MS;
    stream.push(noise(FRAMES));
    const rest = sink.packets.slice(before);
    expect(rest.length).toBeGreaterThan(0);
    // Nur Kopf und Ende sind gesetzt, dazwischen ist Stille.
    expect(rest.every(({ payload }) => payload[700] === 0)).toBe(true);
  });
});

describe('Lautsprecher', () => {
  let speaker: FakeSpeaker;
  let speakers: Speakers;
  let services: ServiceRecord[];
  const memory = new Map<string, RememberedSpeaker>();
  const ID = '0A0B0C0D0E0F';

  const create = () =>
    new Speakers(
      {
        read: (id) => memory.get(id) ?? null,
        write: (id, entry) => memory.set(id, entry),
        seal: (secret) => `x${secret}`,
        unseal: (sealed) => sealed.slice(1),
      },
      () => undefined,
      ((onService) => {
        services.forEach(onService);
        return Promise.resolve();
      }) as typeof browse,
    );
  const announce = (kind: 'raop' | 'airplay', txt = {}) => {
    services.push({
      name:
        kind === 'raop'
          ? `${ID}@Küche._raop._tcp.local`
          : 'Küche._airplay._tcp.local',
      host: 'k.local',
      address: '127.0.0.1',
      port: speaker.port,
      txt:
        kind === 'raop'
          ? { et: '0,1', ...txt }
          : { deviceid: '0A:0B:0C:0D:0E:0F', features: AP2_FEATURES, ...txt },
    });
  };
  const view = () => speakers.views()[0];
  const hear = async (pcm: Buffer) => {
    speakers.push(pcm);
    const count = Math.floor(pcm.length / 1408);
    await vi.waitFor(() => {
      expect(speaker.packets).toHaveLength(count);
    });
    return Buffer.concat(
      speaker.packets
        .sort((a, b) => a.sequence - b.sequence)
        .map((packet) => packet.pcm),
    );
  };

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockReturnValue(undefined);
    memory.clear();
    services = [];
    speaker = await FakeSpeaker.start();
    speakers = create();
  });
  afterEach(async () => {
    await speakers.turnAllOff();
    speaker.stop();
    vi.restoreAllMocks();
  });

  it('bekommt über klassisches AirPlay jeden Tonwert unverändert', async () => {
    announce('raop');
    await speakers.search();
    await speakers.turnOn(ID);
    expect(view()?.status).toBe('playing');
    const pcm = noise(352 * 6);
    expect((await hear(pcm)).equals(pcm)).toBe(true);
    expect(speaker.syncs[0]?.[0]).toBe(0x90);
    expect(speaker.requests).toEqual([
      'OPTIONS',
      'ANNOUNCE',
      'SETUP',
      'RECORD',
      'SET_PARAMETER',
    ]);
    await speakers.turnOff(ID);
    expect(speaker.requests.at(-1)).toBe('TEARDOWN');
  });

  it('koppelt und verschlüsselt mit AirPlay 2', async () => {
    announce('airplay');
    await speakers.search();
    await speakers.turnOn(ID);
    expect(view()).toMatchObject({ status: 'playing', problem: null });
    const pcm = noise(352 * 6);
    expect((await hear(pcm)).equals(pcm)).toBe(true);
    expect(speaker.requests.slice(0, 5)).toEqual([
      'POST /pair-setup',
      'POST /pair-setup',
      'SETUP',
      'RECORD',
      'SETUP',
    ]);
  });

  it('weicht auf den alten Weg aus, wenn die Kopplung scheitert', async () => {
    speaker.refusesPairing = true;
    announce('airplay');
    announce('raop');
    await speakers.search();
    await speakers.turnOn(ID);
    expect(view()?.status).toBe('playing');
    expect(speaker.requests).toContain('ANNOUNCE');
  });

  it('erklärt, wenn ein Gerät nur gekoppelte Geräte zulässt', async () => {
    speaker.refusesPairing = true;
    announce('airplay');
    await speakers.search();
    await speakers.turnOn(ID);
    expect(view()?.status).toBe('failed');
    expect(view()?.problem).toContain('Home-App');
  });

  it('fragt nach dem Passwort und merkt es sich', async () => {
    speaker.stop();
    speaker = await FakeSpeaker.start('geheim');
    announce('raop', { pw: 'true' });
    await speakers.search();
    await speakers.turnOn(ID);
    expect(view()).toMatchObject({ status: 'off', asksPassword: true });
    expect(speaker.requests).toEqual([]);

    await speakers.turnOn(ID, 'falsch');
    expect(view()).toMatchObject({
      status: 'failed',
      problem: 'Das Passwort stimmt nicht.',
    });
    expect(memory.size).toBe(0);

    await speakers.turnOn(ID, 'geheim');
    expect(view()?.status).toBe('playing');
    await speakers.turnAllOff();
    speakers = create();
    await speakers.search();
    await speakers.turnOn(ID);
    expect(view()?.status).toBe('playing');
  });

  it('liefert verlorene Pakete nach und beantwortet die Frage nach der Zeit', async () => {
    announce('raop');
    await speakers.search();
    await speakers.turnOn(ID);
    const pcm = noise(352 * 4);
    const control = once(speaker.control, 'message');
    await hear(pcm);
    const [, from] = (await control) as [Buffer, { port: number }];
    const lost = speaker.packets[2];
    if (!lost) throw new Error('kein Paket');
    speaker.packets.length = 0;
    const ask = Buffer.from([0x80, 0xd5, 0, 1, 0, 0, 0, 1]);
    ask.writeUInt16BE(lost.sequence, 4);
    speaker.control.send(ask, from.port, '127.0.0.1');
    await vi.waitFor(() => {
      expect(speaker.packets).toEqual([lost]);
    });
  });

  it('verbindet sich nach einem Aussetzer von selbst wieder', async () => {
    announce('raop');
    await speakers.search();
    await speakers.turnOn(ID);
    speaker.hangUp();
    await vi.waitFor(() => {
      expect(view()?.status).toBe('connecting');
    });
    await vi.waitFor(
      () => {
        expect(view()?.status).toBe('playing');
      },
      { timeout: 6000, interval: 100 },
    );
  }, 10_000);

  it('schickt Titel und Cover mit', async () => {
    announce('raop');
    await speakers.search();
    speakers.describe({ title: 'Töne', artist: 'Mia', album: 'Übung' });
    await speakers.turnOn(ID);
    speakers.setArtwork({ mime: 'image/jpeg', data: Buffer.from('bild') });
    await vi.waitFor(() => {
      expect(speaker.bodies.get('image/jpeg SET_PARAMETER')?.toString()).toBe(
        'bild',
      );
    });
    expect(
      speaker.bodies.get('application/x-dmap-tagged SET_PARAMETER')?.toString(),
    ).toContain('Töne');
  });
});
