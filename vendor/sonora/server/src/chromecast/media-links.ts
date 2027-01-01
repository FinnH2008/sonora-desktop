/**
 * Adressen, unter denen ein Cast-Gerät genau einen Titel holen darf. Das Gerät
 * kann sich nicht anmelden, darum steckt in der Adresse ein Zufallsschlüssel,
 * der nur für dieses eine Stück gilt und bald verfällt. Nur im Arbeitsspeicher.
 */
import crypto from 'node:crypto';

export type CastMediaTarget =
  | { kind: 'track'; trackId: string; format: 'raw' | 'mp3' }
  | { kind: 'radio'; stationId: string }
  | { kind: 'cover'; entityId: string };

const IDLE_MS = 60 * 60_000;
const LONGEST_MS = 6 * 60 * 60_000;
const MAX_LINKS = 500;

export interface CastMediaLinks {
  create(target: CastMediaTarget): string;
  resolve(token: string): CastMediaTarget | null;
}

export function createCastMediaLinks(
  now: () => number = Date.now,
): CastMediaLinks {
  const links = new Map<
    string,
    { target: CastMediaTarget; usedAt: number; createdAt: number }
  >();
  const isStale = (entry: { usedAt: number; createdAt: number }): boolean =>
    now() - entry.usedAt > IDLE_MS || now() - entry.createdAt > LONGEST_MS;

  return {
    create(target) {
      for (const [token, entry] of links) {
        if (isStale(entry) || links.size >= MAX_LINKS) links.delete(token);
        else break;
      }
      const token = crypto.randomBytes(24).toString('base64url');
      links.set(token, { target, usedAt: now(), createdAt: now() });
      return token;
    },
    resolve(token) {
      const entry = links.get(token);
      if (!entry) return null;
      if (isStale(entry)) {
        links.delete(token);
        return null;
      }
      entry.usedAt = now();
      return entry.target;
    },
  };
}
