import dgram from 'node:dgram';
import os from 'node:os';

function name(...labels: string[]): Buffer {
  return Buffer.concat([
    ...labels.map((label) => {
      const bytes = Buffer.from(label);
      return Buffer.concat([Buffer.from([bytes.length]), bytes]);
    }),
    Buffer.from([0]),
  ]);
}

function record(owner: Buffer, type: number, data: Buffer): Buffer {
  const head = Buffer.alloc(10);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(1, 2);
  head.writeUInt32BE(120, 4);
  head.writeUInt16BE(data.length, 8);
  return Buffer.concat([owner, head, data]);
}

/** Meldet einen Lautsprecher im Heimnetz an, wie es echte Geräte tun. */
export async function announce(
  label: string,
  port: number,
): Promise<() => void> {
  const address = Object.values(os.networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .find(({ family, internal }) => family === 'IPv4' && !internal)?.address;
  if (!address) throw new Error('kein Netz');
  const service = name('_airplay', '_tcp', 'local');
  const instance = name(label, '_airplay', '_tcp', 'local');
  const host = name('probe', 'local');
  const target = Buffer.alloc(6);
  target.writeUInt16BE(port, 4);
  const txt = [
    'deviceid=0A:0B:0C:0D:0E:0F',
    'features=0x405FCA00,0x1C340',
    'model=AudioAccessory5,1',
  ].map((entry) => Buffer.from(`${String.fromCharCode(entry.length)}${entry}`));
  const answer = Buffer.concat([
    Buffer.from([0, 0, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 3]),
    record(service, 12, instance),
    record(instance, 33, Buffer.concat([target, host])),
    record(instance, 16, Buffer.concat(txt)),
    record(host, 1, Buffer.from(address.split('.').map(Number))),
  ]);
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  socket.on('message', (message, from) => {
    if (message.includes('_airplay')) {
      socket.send(answer, from.port, from.address);
    }
  });
  await new Promise<void>((resolve) => {
    socket.bind(5353, () => {
      resolve();
    });
  });
  socket.addMembership('224.0.0.251', address);
  return () => {
    socket.close();
  };
}
