/**
 * Ein CD-Brenner, den es nicht gibt: versteht die Befehle, mit denen Windows
 * ein echtes Laufwerk anspricht (MMC), und merkt sich, was es brennen soll.
 */
const LAST_LEAD_OUT = { cdr: [79, 59, 74], cdrw: [79, 59, 74] };
const LEAD_IN = [97, 26, 66];
const SPEEDS = [48, 40, 32, 24, 16, 10, 8, 4];
const KB_PER_SPEED = 176.4;
const OK = 0;
const CHECK = 2;

const SENSE = {
  noMedia: [2, 0x3a, 0],
  changed: [6, 0x28, 0],
  badCommand: [5, 0x20, 0],
  badField: [5, 0x24, 0],
  wrongMedia: [5, 0x30, 0],
  outOfRange: [5, 0x21, 0],
};

export function lbaOf([m, s, f]) {
  return (m * 60 + s) * 75 + f - 150;
}

function kbps(speed) {
  return Math.round(speed * KB_PER_SPEED);
}

function fail(name) {
  const [key, code, qualifier] = SENSE[name];
  const sense = Buffer.alloc(18);
  sense[0] = 0x70;
  sense[2] = key;
  sense[7] = 10;
  sense[12] = code;
  sense[13] = qualifier;
  return { status: CHECK, sense };
}

function answer(data = Buffer.alloc(0), limit = data.length) {
  return { status: OK, data: data.subarray(0, limit) };
}

/** Größe eines Sektors je nach Schreibart in der Modusseite 5. */
const BLOCK_SIZES = { 0: 2352, 1: 2368, 2: 2448, 3: 2448, 8: 2048 };

export class ScsiBurner {
  constructor({ log = () => undefined } = {}) {
    this.log = log;
    this.media = null;
    this.hasChanged = false;
    this.unknown = new Set();
    this.speed = 48;
    /** So lange braucht das Laufwerk für jedes Stück. */
    this.writeDelayMs = 0;
    /** Ältere Laufwerke können nur Titel für Titel brennen. */
    this.canMaster = true;
    this.page5 = this.defaultPage5();
  }

  /** `cdr` oder `cdrw`; `null` nimmt die Scheibe heraus. */
  insert(kind) {
    this.media = kind && {
      kind,
      isBlank: true,
      isClosed: false,
      writes: [],
      /** Nur wenn einzeln gebrannt wird: jeder Titel mit Anfang und Länge. */
      tracks: [],
      openTrack: null,
      files: new Map(),
      cueSheet: null,
    };
    this.hasChanged = true;
  }

  defaultPage5() {
    const page = Buffer.alloc(52);
    page[0] = 5;
    page[1] = 50;
    page[2] = 0x41;
    page[3] = 0x04;
    page[4] = 8;
    page.writeUInt16BE(150, 14);
    return page;
  }

  get writeMode() {
    return {
      type: this.page5[2] & 0x0f,
      blockType: this.page5[4] & 0x0f,
      blockSize: BLOCK_SIZES[this.page5[4] & 0x0f] ?? 2048,
    };
  }

  execute(cdb, dataOut) {
    const { media } = this;
    const limit16 = cdb.readUInt16BE(7);
    switch (cdb[0]) {
      case 0x00:
        if (!media) return fail('noMedia');
        if (this.hasChanged) {
          this.hasChanged = false;
          return fail('changed');
        }
        return answer();
      case 0x03: {
        const { sense } = fail('noMedia');
        sense[2] = 0;
        sense[12] = 0;
        return answer(sense, cdb[4]);
      }
      case 0x12:
        return this.inquiry(cdb);
      case 0x1a:
        return this.modeSense(cdb[2] & 0x3f, cdb[4], true);
      case 0x5a:
        return this.modeSense(cdb[2] & 0x3f, limit16, false);
      case 0x55:
        return this.modeSelect(dataOut);
      case 0x1b:
        if ((cdb[4] & 3) === 2) this.insert(null);
        return answer();
      case 0x1e: // Verriegeln
      case 0x2b: // Suchen
      case 0x35: // Puffer leeren
      case 0x54: // Laser einmessen
      case 0xb6: // Geschwindigkeit
        if (cdb[0] === 0x35 && this.media?.writes.length > 0) {
          this.closeTrack();
          this.settle();
        }
        return answer();
      case 0xbb:
        // 0xffff heißt: so schnell es geht.
        this.speed = Math.min(
          SPEEDS[0],
          Math.round(cdb.readUInt16BE(4) / KB_PER_SPEED),
        );
        return answer();
      case 0x25:
        return this.readCapacity();
      case 0x28:
        return this.read(cdb.readInt32BE(2), cdb.readUInt16BE(7));
      case 0xa8:
        return this.read(cdb.readInt32BE(2), cdb.readUInt32BE(6));
      case 0x2a:
        return this.write(cdb.readInt32BE(2), cdb.readUInt16BE(7), dataOut);
      case 0xaa:
        return this.write(cdb.readInt32BE(2), cdb.readUInt32BE(6), dataOut);
      case 0x43:
        return this.readToc(cdb);
      case 0x46:
        return this.getConfiguration(cdb, limit16);
      case 0xbe:
        return this.readSound(cdb.readInt32BE(2), cdb.readUIntBE(6, 3));
      case 0x4a:
        return this.getEvent(cdb, limit16);
      case 0x51:
        return media ? this.discInformation(limit16) : fail('noMedia');
      case 0x52:
        return media ? this.trackInformation(cdb, limit16) : fail('noMedia');
      case 0x5b:
        this.closeTrack();
        if (media) this.settle((cdb[2] & 7) >= 2);
        return answer();
      case 0x5c: {
        const data = Buffer.alloc(12);
        data.writeUInt16BE(10, 0);
        data.writeUInt32BE(2 * 1024 * 1024, 4);
        data.writeUInt32BE(2 * 1024 * 1024, 8);
        return answer(data, limit16);
      }
      case 0x5d:
        media.cueSheet = Buffer.from(dataOut);
        return answer();
      case 0xa0: {
        const data = Buffer.alloc(16);
        data.writeUInt32BE(8, 0);
        return answer(data, cdb.readUInt32BE(6));
      }
      case 0xa1:
        if (media?.kind !== 'cdrw') return fail('wrongMedia');
        this.insert('cdrw');
        this.hasChanged = false;
        return answer();
      case 0xac:
        return this.getPerformance(cdb);
      case 0xbd:
        return answer(Buffer.alloc(8), cdb.readUInt16BE(8));
      default:
        this.unknown.add(cdb[0]);
        return fail('badCommand');
    }
  }

  inquiry(cdb) {
    const limit = cdb.readUInt16BE(3);
    if (cdb[1] & 1) {
      const pages = {
        0x00: Buffer.from([0x00, 0x80, 0x83]),
        0x80: Buffer.from('SONORA0001'),
        0x83: Buffer.concat([
          Buffer.from([0x02, 0x01, 0, 24]),
          Buffer.from('SONORA  PROBEBRENNER0001'),
        ]),
      };
      const page = pages[cdb[2]];
      if (!page) return fail('badField');
      return answer(
        Buffer.concat([Buffer.from([5, cdb[2], 0, page.length]), page]),
        limit,
      );
    }
    const data = Buffer.alloc(96);
    data[0] = 5;
    data[1] = 0x80;
    data[2] = 5;
    data[3] = 2;
    data[4] = 91;
    data.write('SONORA  PROBEBRENNER    1.0 ', 8, 'latin1');
    return answer(data, limit);
  }

  modeSense(page, limit, isShort) {
    const pages = {
      0x01: Buffer.from([0x01, 0x0a, 0xc0, 0x10, 0, 0, 0, 0, 0x10, 0, 0, 0]),
      0x05: this.page5,
      0x08: Buffer.from([0x08, 0x0a, 0x04, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
      0x1a: Buffer.from([0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
      0x1d: Buffer.from([0x1d, 0x0a, 0, 0, 0x04, 0, 0, 0x3c, 0, 0x3c, 0, 0]),
      0x2a: this.capabilities(),
    };
    const chosen = page === 0x3f ? Object.values(pages) : [pages[page]];
    if (!chosen[0]) return fail('badField');
    const body = Buffer.concat(chosen);
    const header = Buffer.alloc(isShort ? 4 : 8);
    if (isShort) header[0] = body.length + 3;
    else header.writeUInt16BE(body.length + 6, 0);
    return answer(Buffer.concat([header, body]), limit);
  }

  capabilities() {
    const page = Buffer.alloc(32 + SPEEDS.length * 4);
    page[0] = 0x2a;
    page[1] = page.length - 2;
    page[2] = 0x07; // liest CD-R, CD-RW, Pakete
    page[3] = 0x07; // schreibt CD-R, CD-RW, kann üben
    page[4] = 0xf1;
    page[5] = 0x7f;
    page[6] = 0x2b;
    page[7] = 0x20; // R bis W auch im Vorspann
    page.writeUInt16BE(kbps(48), 8);
    page.writeUInt16BE(2048, 12);
    page.writeUInt16BE(kbps(48), 14);
    page.writeUInt16BE(kbps(48), 18);
    page.writeUInt16BE(kbps(this.speed), 20);
    page.writeUInt16BE(kbps(this.speed), 28);
    page.writeUInt16BE(SPEEDS.length, 30);
    SPEEDS.forEach((speed, index) => {
      page.writeUInt16BE(kbps(speed), 34 + index * 4);
    });
    return page;
  }

  modeSelect(data) {
    const start = 8 + data.readUInt16BE(6);
    if ((data[start] & 0x3f) === 5) {
      data.copy(this.page5, 0, start, Math.min(data.length, start + 52));
      this.page5[0] = 5;
    }
    return answer();
  }

  getConfiguration(cdb, limit) {
    const kind = this.media?.kind;
    const profile = kind === 'cdr' ? 0x09 : kind === 'cdrw' ? 0x0a : 0;
    const feature = (code, version, isPersistent, isCurrent, data = []) =>
      Buffer.from([
        code >> 8,
        code & 0xff,
        (version << 2) | (isPersistent ? 2 : 0) | (isCurrent ? 1 : 0),
        data.length,
        ...data,
      ]);
    const canWrite = kind !== undefined && !this.media.isClosed;
    const features = [
      feature(
        0x0000,
        0,
        true,
        true,
        [0x0a, 0x09, 0x08].flatMap((id) => [0, id, id === profile ? 1 : 0, 0]),
      ),
      feature(0x0001, 2, true, true, [0, 0, 0, 1, 1, 0, 0, 0]),
      feature(0x0002, 1, true, true, [2, 0, 0, 0]),
      feature(0x0003, 0, true, true, [0x29, 0, 0, 0]),
      feature(
        0x0010,
        0,
        false,
        Boolean(this.media?.isClosed),
        [0, 0, 8, 0, 0, 1, 0, 0],
      ),
      feature(0x001d, 0, false, Boolean(kind)),
      feature(0x001e, 2, false, Boolean(kind), [0x03, 0, 0, 0]),
      feature(0x0021, 1, false, canWrite, [0, 0x3f, 1, 0, 0, 0, 0, 0]),
      feature(0x002d, 2, false, canWrite, [0x5f, 0, 0x3f, 0xff]),
      ...(this.canMaster
        ? [feature(0x002e, 0, false, canWrite, [0x7f, 0, 0x0c, 0])]
        : []),
      feature(0x0100, 0, true, true),
      feature(0x0105, 1, true, true, [0, 0, 0, 0]),
      feature(0x0107, 4, false, Boolean(kind), [0x1e, 0, 0, 0]),
      feature(0x0108, 0, true, true, [...Buffer.from('SONORA0001  ')]),
    ];
    const start = cdb.readUInt16BE(2);
    const mode = cdb[1] & 3;
    const chosen = features.filter((item) => {
      const code = item.readUInt16BE(0);
      if (mode === 2) return code === start;
      return code >= start && (mode === 0 || (item[2] & 1) === 1);
    });
    const body = Buffer.concat(chosen);
    const header = Buffer.alloc(8);
    header.writeUInt32BE(body.length + 4, 0);
    header.writeUInt16BE(profile, 6);
    return answer(Buffer.concat([header, body]), limit);
  }

  getEvent(cdb, limit) {
    if (!(cdb[1] & 1)) return fail('badField');
    if (!(cdb[4] & 0x10)) return answer(Buffer.from([0, 2, 0x80, 0x10]), limit);
    const event = this.hasChanged ? (this.media ? 2 : 3) : 0;
    this.hasChanged = false;
    return answer(
      Buffer.from([0, 6, 4, 0x10, event, this.media ? 2 : 0, 0, 0]),
      limit,
    );
  }

  discInformation(limit) {
    const { media } = this;
    const data = Buffer.alloc(34);
    data.writeUInt16BE(32, 0);
    data[2] =
      (media.kind === 'cdrw' ? 0x10 : 0) |
      (media.isClosed ? 0x0e : media.isBlank ? 0 : 0x05);
    data[3] = data[4] = data[5] = data[6] = 1;
    if (media.tracks.length > 0) {
      data[6] = media.tracks.length + (media.isClosed ? 0 : 1);
    }
    data[7] = 0x20;
    data[8] = media.isBlank ? 0xff : 0;
    if (media.isClosed) data.fill(0xff, 16, 24);
    else {
      data.set([0, ...LEAD_IN], 16);
      data.set([0, ...LAST_LEAD_OUT[media.kind]], 20);
    }
    return answer(data, limit);
  }

  /** Hinter jedem Titel zwei Sektoren Auslauf und zwei Sekunden Pause. */
  get nextStart() {
    const last = this.media.tracks.at(-1);
    return last ? last.start + last.size + 152 : 0;
  }

  closeTrack() {
    const { media } = this;
    if (!media?.openTrack) return;
    media.tracks.push(media.openTrack);
    media.openTrack = null;
  }

  /** Was ein Laufwerk über einen fertigen oder den nächsten Titel weiß. */
  singleTrack(cdb, limit) {
    const { media } = this;
    const wanted = cdb.readUInt32BE(2);
    const index =
      (cdb[1] & 3) === 1
        ? wanted - 1
        : media.tracks.findIndex(
            ({ start, size }) => wanted >= start - 150 && wanted < start + size,
          );
    const track = media.tracks[index];
    const data = Buffer.alloc(36);
    data.writeUInt16BE(34, 0);
    data[2] = track ? index + 1 : media.tracks.length + 1;
    data[3] = 1;
    if (track) {
      data[6] = 0x0f;
      data[7] = 2;
      data.writeUInt32BE(track.start, 8);
      data.writeUInt32BE(track.size, 24);
      data.writeUInt32BE(track.start + track.size - 1, 28);
    } else {
      if (media.isClosed) return fail('badField');
      const free = lbaOf(LAST_LEAD_OUT[media.kind]) - this.nextStart;
      data[6] = 0x4f;
      data[7] = 1;
      data.writeUInt32BE(this.nextStart, 8);
      data.writeUInt32BE(this.nextStart, 12);
      data.writeUInt32BE(free, 16);
      data.writeUInt32BE(free, 24);
    }
    return answer(data, limit);
  }

  trackInformation(cdb, limit) {
    const { media } = this;
    if (media.tracks.length > 0) return this.singleTrack(cdb, limit);
    const data = Buffer.alloc(36);
    const used = media.isBlank ? 0 : this.end;
    const free = lbaOf(LAST_LEAD_OUT[media.kind]) - used;
    data.writeUInt16BE(34, 0);
    data[2] = data[3] = 1;
    data[5] = 4;
    data[6] = media.isBlank ? 0x4f : 1;
    data[7] = media.isClosed ? 0 : 1;
    data.writeUInt32BE(used, 12);
    data.writeUInt32BE(media.isClosed ? 0 : free, 16);
    data.writeUInt32BE(media.isClosed ? used : free, 24);
    return answer(data, limit);
  }

  /** Der erste Sektor hinter allem, was geschrieben ist. */
  get end() {
    const last = this.media.writes.at(-1);
    return last ? Math.max(0, last.lba + last.count) : 0;
  }

  readCapacity() {
    if (!this.media) return fail('noMedia');
    const data = Buffer.alloc(8);
    data.writeUInt32BE(Math.max(0, this.end - 1), 0);
    data.writeUInt32BE(2048, 4);
    return answer(data);
  }

  readToc(cdb) {
    const { media } = this;
    if (!media) return fail('noMedia');
    const limit = cdb.readUInt16BE(7);
    const format = cdb[2] & 0x0f || cdb[9] >> 6;
    const msf = (cdb[1] & 2) !== 0;
    if (format === 4) {
      const data = Buffer.alloc(28);
      data.writeUInt16BE(26, 0);
      data[4] = 0xa3;
      data[6] = 0x80 | (media.kind === 'cdrw' ? 0x40 : 0);
      data.set(LEAD_IN, 8);
      data.set(LAST_LEAD_OUT[media.kind], 12);
      return answer(data, limit);
    }
    const burnt = this.mastered();
    if (burnt && format === 0) {
      return this.soundToc(limit, msf, burnt.starts, burnt.leadOut);
    }
    if (burnt && format === 5) {
      const header = Buffer.from([0, 0, 0, 0]);
      header.writeUInt16BE(burnt.packs.length + 2, 0);
      return answer(Buffer.concat([header, burnt.packs]), limit);
    }
    if (media.tracks.length > 0 && format === 0) {
      const starts = media.tracks.map(({ start }) => start);
      return this.soundToc(limit, msf, starts, this.end);
    }
    if (!media.isClosed || media.writes[0]?.size !== 2048) {
      return fail('badField');
    }
    if (format === 1) {
      return answer(
        Buffer.from([0, 10, 1, 1, 0, 0x14, 1, 0, 0, 0, 0, 0]),
        limit,
      );
    }
    if (format !== 0) return fail('badField');
    const data = Buffer.alloc(20);
    data.set([0, 18, 1, 1, 0, 0x14, 1, 0]);
    data.set([0, 0x14, 0xaa, 0], 12);
    if (msf) {
      const end = this.end + 150;
      data.set([0, 0, 2, 0], 8);
      data.set(
        [0, Math.floor(end / 4500), Math.floor(end / 75) % 60, end % 75],
        16,
      );
    } else data.writeUInt32BE(this.end, 16);
    return answer(data, limit);
  }

  /**
   * Was auf einer in einem Zug gebrannten Ton-CD steht: Titelanfänge und
   * CD-Text, so wie sie im Vorspann geschrieben wurden.
   */
  mastered() {
    const { media } = this;
    const size = media?.writes[0]?.size;
    if (!media?.isClosed || size !== 2448) return null;
    if (media.burnt) return media.burnt;
    const first = media.writes[0].lba;
    const image = Buffer.concat(media.writes.map(({ data }) => data));
    const bcd = (value) => (value >> 4) * 10 + (value & 15);
    const points = new Map();
    const symbols = [];
    for (let lba = first; lba < -150; lba += 1) {
      const at = (lba - first) * size + 2352;
      const q = Buffer.alloc(12);
      for (let bit = 0; bit < 96; bit += 1) {
        if (image[at + bit] & 0x40) q[bit >> 3] |= 0x80 >> (bit & 7);
        symbols.push(image[at + bit] & 0x3f);
      }
      if ((q[0] & 15) === 1 && q[1] === 0) {
        points.set(
          q[2].toString(16),
          (bcd(q[7]) * 60 + bcd(q[8])) * 75 + bcd(q[9]) - 150,
        );
      }
    }
    const bytes = Buffer.alloc((symbols.length / 4) * 3);
    for (let i = 0, to = 0; i < symbols.length; i += 4, to += 3) {
      const [a, b, c, d] = symbols.slice(i, i + 4);
      bytes.writeUIntBE((a << 18) | (b << 12) | (c << 6) | d, to, 3);
    }
    // Ein Satz CD-Text beginnt mit dem Titel der ganzen Scheibe.
    const packs = [];
    const from = bytes.indexOf(Buffer.from([0x80, 0, 0]));
    for (let at = from; from >= 0 && at + 18 <= bytes.length; at += 18) {
      if (bytes[at] < 0x80 || bytes[at] > 0x8f) break;
      if (packs.length > 0 && bytes[at + 2] === 0) break;
      packs.push(bytes.subarray(at, at + 18));
    }
    const starts = [];
    for (let n = 1; points.has(String(n)); n += 1) {
      starts.push(points.get(String(n)));
    }
    media.burnt = {
      starts,
      leadOut: points.get('a2'),
      packs: Buffer.concat(packs),
      image,
      first,
    };
    return media.burnt;
  }

  /** Liest Ton so, wie er auf der Scheibe liegt. */
  readSound(lba, count) {
    const burnt = this.mastered();
    if (!this.media) return fail('noMedia');
    if (!burnt) return fail('wrongMedia');
    if (lba + count > burnt.leadOut) return fail('outOfRange');
    return answer(
      Buffer.concat(
        Array.from({ length: count }, (_, index) => {
          const at = (lba + index - burnt.first) * 2448;
          return burnt.image.subarray(at, at + 2352);
        }),
      ),
    );
  }

  soundToc(limit, msf, tracks, leadOut) {
    const rows = [...tracks, leadOut].map((lba, index) => {
      const row = Buffer.alloc(8);
      row[1] = 0x10;
      row[2] = index < tracks.length ? index + 1 : 0xaa;
      if (msf) {
        const at = lba + 150;
        row.set([Math.floor(at / 4500), Math.floor(at / 75) % 60, at % 75], 5);
      } else row.writeUInt32BE(lba, 4);
      return row;
    });
    const body = Buffer.concat([Buffer.from([1, tracks.length]), ...rows]);
    const size = Buffer.alloc(2);
    size.writeUInt16BE(body.length);
    return answer(Buffer.concat([size, body]), limit);
  }

  getPerformance(cdb) {
    const type = cdb[10];
    const last = lbaOf(LAST_LEAD_OUT.cdr);
    if (type === 3) {
      const rows = SPEEDS.map((speed) => {
        const row = Buffer.alloc(16);
        row.writeUInt32BE(last, 4);
        row.writeUInt32BE(kbps(48), 8);
        row.writeUInt32BE(kbps(speed), 12);
        return row;
      });
      const header = Buffer.alloc(8);
      header.writeUInt32BE(rows.length * 16 + 4, 0);
      return answer(
        Buffer.concat([header, ...rows]),
        8 + cdb.readUInt16BE(8) * 16,
      );
    }
    if (type !== 0) return fail('badField');
    const data = Buffer.alloc(24);
    data.writeUInt32BE(20, 0);
    data[4] = cdb[1] & 4 ? 2 : 0;
    data.writeUInt32BE(kbps(this.speed), 12);
    data.writeUInt32BE(last, 16);
    data.writeUInt32BE(kbps(this.speed), 20);
    return answer(data, 8 + cdb.readUInt16BE(8) * 16);
  }

  write(lba, count, data) {
    const { media } = this;
    if (!media) return fail('noMedia');
    if (media.isClosed) return fail('wrongMedia');
    const size = data.length / count;
    media.isBlank = false;
    media.writes.push({ lba, count, size, mode: this.writeMode, data });
    if (this.writeMode.type === 1 && size === 2352) {
      media.openTrack ??= { start: lba, size: 0 };
      media.openTrack.size += count;
    }
    return answer();
  }

  settle(isLast = this.writeMode.type === 3) {
    if (!isLast || !this.media || this.media.writes.length === 0) return;
    this.media.isClosed = true;
    this.hasChanged = false;
  }

  read(lba, count) {
    const { media } = this;
    if (!media) return fail('noMedia');
    if (media.isBlank || media.writes[0].size !== 2048)
      return fail('wrongMedia');
    if (lba + count > this.end) return fail('outOfRange');
    media.image ??= Buffer.concat(media.writes.map((item) => item.data));
    const start = lba - media.writes[0].lba;
    return answer(media.image.subarray(start * 2048, (start + count) * 2048));
  }
}
