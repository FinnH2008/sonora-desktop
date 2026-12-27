/**
 * Reicht ein nachgebautes Laufwerk über iSCSI weiter. Windows bindet es damit
 * ein wie ein echtes, ganz ohne eigenen Treiber.
 */
import net from 'node:net';

export const TARGET_NAME = 'iqn.2024-01.de.sonora:probebrenner';
const HEADER = 48;
const MAX_SEGMENT = 65536;
const MAX_BURST = 262144;
const NONE = 0xffffffff;

const ANSWERS = {
  AuthMethod: 'None',
  HeaderDigest: 'None',
  DataDigest: 'None',
  InitialR2T: 'Yes',
  ImmediateData: 'No',
  MaxBurstLength: String(MAX_BURST),
  FirstBurstLength: String(MAX_SEGMENT),
  DefaultTime2Wait: '2',
  DefaultTime2Retain: '0',
  MaxOutstandingR2T: '1',
  MaxConnections: '1',
  DataPDUInOrder: 'Yes',
  DataSequenceInOrder: 'Yes',
  ErrorRecoveryLevel: '0',
  IFMarker: 'No',
  OFMarker: 'No',
};

function readPairs(data) {
  return new Map(
    data
      .toString('utf8')
      .split('\0')
      .filter(Boolean)
      .map((pair) => {
        const at = pair.indexOf('=');
        return [pair.slice(0, at), pair.slice(at + 1)];
      }),
  );
}

function writePairs(pairs) {
  return Buffer.from(pairs.map(([key, value]) => `${key}=${value}\0`).join(''));
}

class Session {
  constructor(socket, device, log) {
    this.socket = socket;
    this.device = device;
    this.log = log;
    this.statSn = 1;
    this.expectedCommand = 1;
    this.peerSegment = 8192;
    this.pending = new Map();
    this.nextTag = 1;
    this.buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.drain();
    });
    socket.on('error', () => undefined);
  }

  drain() {
    while (this.buffer.length >= HEADER) {
      const extra = this.buffer[4] * 4;
      const length = this.buffer.readUIntBE(5, 3);
      const total = HEADER + extra + ((length + 3) & ~3);
      if (this.buffer.length < total) return;
      const header = this.buffer.subarray(0, HEADER);
      const data = this.buffer.subarray(
        HEADER + extra,
        HEADER + extra + length,
      );
      this.buffer = this.buffer.subarray(total);
      this.receive(header, Buffer.from(data));
    }
  }

  /** Schickt eine Antwort; `counts` heißt, sie verbraucht eine Statusnummer. */
  send(opcode, flags, request, fill, data = Buffer.alloc(0), counts = true) {
    const header = Buffer.alloc(HEADER);
    header[0] = opcode;
    header[1] = flags;
    header.writeUIntBE(data.length, 5, 3);
    request.copy(header, 16, 16, 20);
    header.writeUInt32BE(this.statSn, 24);
    header.writeUInt32BE(this.expectedCommand, 28);
    header.writeUInt32BE((this.expectedCommand + 32) >>> 0, 32);
    fill?.(header);
    if (counts) this.statSn += 1;
    const padding = Buffer.alloc((4 - (data.length % 4)) % 4);
    this.socket.write(Buffer.concat([header, data, padding]));
  }

  receive(header, data) {
    const opcode = header[0] & 0x3f;
    const isImmediate = (header[0] & 0x40) !== 0;
    if (opcode !== 0x05 && opcode !== 0x03 && !isImmediate) {
      this.expectedCommand = (header.readUInt32BE(24) + 1) >>> 0;
    }
    switch (opcode) {
      case 0x03:
        this.login(header, data);
        return;
      case 0x04:
        this.text(header, data);
        return;
      case 0x00:
        if (header.readUInt32BE(16) === NONE) return;
        this.send(
          0x20,
          0x80,
          header,
          (out) => {
            header.copy(out, 8, 8, 16);
            out.writeUInt32BE(NONE, 20);
          },
          data,
        );
        return;
      case 0x01:
        this.command(header);
        return;
      case 0x05:
        this.dataOut(header, data);
        return;
      case 0x02:
        this.pending.clear();
        this.send(0x22, 0x80, header);
        return;
      case 0x06:
        this.send(0x26, 0x80, header);
        this.socket.end();
        return;
      default:
        this.log(`Unbekannte iSCSI-Nachricht ${opcode.toString(16)}`);
    }
  }

  login(header, data) {
    const asked = readPairs(data);
    this.expectedCommand = header.readUInt32BE(24);
    const segment = Number(asked.get('MaxRecvDataSegmentLength'));
    if (segment > 0) this.peerSegment = Math.min(segment, MAX_SEGMENT);
    const pairs = [];
    for (const key of asked.keys()) {
      if (key === 'MaxRecvDataSegmentLength') {
        pairs.push([key, String(MAX_SEGMENT)]);
      } else if (key in ANSWERS) pairs.push([key, ANSWERS[key]]);
      else if (
        ![
          'InitiatorName',
          'InitiatorAlias',
          'TargetName',
          'SessionType',
        ].includes(key)
      ) {
        pairs.push([key, 'NotUnderstood']);
      }
    }
    if (asked.has('TargetName')) pairs.push(['TargetPortalGroupTag', '1']);
    this.send(
      0x23,
      header[1] & 0x8f,
      header,
      (out) => {
        header.copy(out, 8, 8, 14);
        out.writeUInt16BE(1, 14);
      },
      writePairs(pairs),
    );
  }

  text(header, data) {
    const pairs = readPairs(data).has('SendTargets')
      ? [
          ['TargetName', TARGET_NAME],
          [
            'TargetAddress',
            `${this.socket.localAddress.replace('::ffff:', '')}:${String(this.socket.localPort)},1`,
          ],
        ]
      : [];
    this.send(
      0x24,
      0x80,
      header,
      (out) => out.writeUInt32BE(NONE, 20),
      writePairs(pairs),
    );
  }

  command(header) {
    const cdb = Buffer.from(header.subarray(32, 48));
    const length = header.readUInt32BE(20);
    const task = { header: Buffer.from(header), cdb, length, at: 0 };
    if (!(header[1] & 0x20) || length === 0) {
      this.finish(task, Buffer.alloc(0));
      return;
    }
    task.data = Buffer.alloc(length);
    task.tag = this.nextTag;
    this.nextTag += 1;
    this.pending.set(task.tag, task);
    this.ask(task);
  }

  /** Bittet um das nächste Stück der Daten zu einem Schreibbefehl. */
  ask(task) {
    const size = Math.min(MAX_BURST, task.length - task.at);
    task.until = task.at + size;
    this.send(
      0x31,
      0x80,
      task.header,
      (out) => {
        task.header.copy(out, 8, 8, 16);
        out.writeUInt32BE(task.tag, 20);
        out.writeUInt32BE(task.round ?? 0, 36);
        out.writeUInt32BE(task.at, 40);
        out.writeUInt32BE(size, 44);
      },
      undefined,
      false,
    );
    task.round = (task.round ?? 0) + 1;
  }

  dataOut(header, data) {
    const task = this.pending.get(header.readUInt32BE(20));
    if (!task) return;
    data.copy(task.data, header.readUInt32BE(40));
    task.at += data.length;
    if (task.at < task.until) return;
    if (task.at < task.length) {
      this.ask(task);
      return;
    }
    this.pending.delete(task.tag);
    setTimeout(() => {
      this.finish(task, task.data);
    }, this.device.writeDelayMs);
  }

  finish({ header, cdb, length }, dataOut) {
    const { status, sense, data } = this.device.execute(cdb, dataOut);
    this.log(
      `${cdb.toString('hex')} ${status === 0 ? 'gut' : sense.toString('hex', 0, 14)} ${data?.length ? data.toString('hex', 0, 40) : ''}`,
    );
    if (status !== 0) {
      const size = Buffer.alloc(2);
      size.writeUInt16BE(sense.length);
      this.respond(header, status, length, Buffer.concat([size, sense]));
      return;
    }
    const isRead = (header[1] & 0x40) !== 0;
    if (!isRead || length === 0) {
      this.respond(header, 0, 0);
      return;
    }
    const sent = data.subarray(0, length);
    for (let at = 0, round = 0; at < sent.length; round += 1) {
      const piece = sent.subarray(at, at + this.peerSegment);
      const offset = at;
      at += piece.length;
      this.send(
        0x25,
        at >= sent.length ? 0x80 : 0,
        header,
        (out) => {
          out.writeUInt32BE(0, 24);
          out.writeUInt32BE(NONE, 20);
          out.writeUInt32BE(round, 36);
          out.writeUInt32BE(offset, 40);
        },
        piece,
        false,
      );
    }
    this.respond(header, 0, length - sent.length);
  }

  respond(header, status, missing, data) {
    this.send(
      0x21,
      missing > 0 ? 0x82 : 0x80,
      header,
      (out) => {
        out[3] = status;
        out.writeUInt32BE(missing, 44);
      },
      data,
    );
  }
}

export function serveIscsi(
  device,
  { port = 3260, log = () => undefined } = {},
) {
  const server = net.createServer((socket) => {
    socket.setNoDelay(true);
    new Session(socket, device, log);
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
