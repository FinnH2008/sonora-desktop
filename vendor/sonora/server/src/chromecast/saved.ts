/**
 * Von Hand eingetragene Cast-Geräte bleiben nach einem Neustart erhalten. Das
 * braucht man, wenn die Suche nicht durchkommt (Docker ohne Host-Netz).
 */
import { NotFoundError } from '@sonora/core';
import type { createRepositories } from '@sonora/db';
import type { FastifyBaseLogger } from 'fastify';
import {
  listRealLanIpv4Addresses,
  type UpnpControlPoint,
} from '../upnp-control-point.js';
import { createChromecastControlPoint } from './control-point.js';
import type { CastMediaLinks } from './media-links.js';

const SETTING_KEY = 'chromecast.addresses';
const MAX_SAVED = 16;

type Repos = ReturnType<typeof createRepositories>;

function savedAddresses(repos: Repos): string[] {
  try {
    const value = repos.settings.getSetting(SETTING_KEY).value;
    return Array.isArray(value)
      ? value.filter((entry): entry is string => typeof entry === 'string')
      : [];
  } catch (err) {
    if (err instanceof NotFoundError) return [];
    throw err;
  }
}

export function rememberChromecast(
  repos: Repos,
  address: string,
  userId: string,
): void {
  const addresses = [...new Set([...savedAddresses(repos), address])];
  repos.settings.setSetting(SETTING_KEY, addresses.slice(-MAX_SAVED), userId);
}

export function createSavedChromecasts(
  repos: Repos,
  links: CastMediaLinks,
  logger: FastifyBaseLogger,
): UpnpControlPoint {
  const point = createChromecastControlPoint({
    links,
    logger,
    interfaces: listRealLanIpv4Addresses,
  });
  for (const address of savedAddresses(repos)) {
    void point.registerRendererByLocation(address).catch((err: unknown) => {
      logger.warn({ err }, 'Gespeichertes Cast-Gerät ließ sich nicht laden');
    });
  }
  return point;
}
