import os from 'node:os';
import type { FoundServer } from '../shared/state.js';
import { type FetchLike, identifyServer } from './server-link.js';

const PORT = 3000;
const PARALLEL = 64;
const TIMEOUT_MS = 1200;
const MAX_NETWORKS = 3;

function isPrivate(address: string): boolean {
  return (
    address.startsWith('10.') ||
    address.startsWith('192.168.') ||
    /^172\.(?:1[6-9]|2\d|3[01])\./.test(address)
  );
}

/** Alle Nachbarn in den eigenen Heimnetzen, je Netz höchstens 254. */
export function neighbours(
  interfaces: ReturnType<typeof os.networkInterfaces>,
): string[] {
  const networks = new Set<string>();
  for (const addresses of Object.values(interfaces)) {
    for (const { family, internal, address } of addresses ?? []) {
      if (family !== 'IPv4' || internal || !isPrivate(address)) continue;
      networks.add(address.split('.').slice(0, 3).join('.'));
    }
  }
  return [...networks]
    .slice(0, MAX_NETWORKS)
    .flatMap((network) =>
      Array.from({ length: 254 }, (_, i) => `${network}.${String(i + 1)}`),
    );
}

/** Sucht im Heimnetz nach Sonora, nur auf ausdrücklichen Wunsch. */
export async function discoverServers(
  fetchImpl: FetchLike,
  hosts = ['127.0.0.1', ...neighbours(os.networkInterfaces())],
): Promise<FoundServer[]> {
  const waiting = [...hosts];
  const found: FoundServer[] = [];
  const work = async () => {
    for (let host = waiting.shift(); host; host = waiting.shift()) {
      const server = await identifyServer(
        fetchImpl,
        `http://${host}:${String(PORT)}`,
        TIMEOUT_MS,
      ).catch(() => null);
      if (server) found.push(server);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, work));
  return found;
}
