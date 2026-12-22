import { sonoraApi } from '../../client.js';

/**
 * Lautsprecher melden das Cover unter der Heimnetz-Adresse des Servers. Die
 * ist unterwegs oder über HTTPS nicht erreichbar, deshalb holt der Browser
 * eigene Cover über dieselbe Adresse wie die App.
 */
export function resolveCastCoverUrl(
  artUrl: string | null | undefined,
): string | null {
  if (!artUrl) return null;
  const encodedId = /\/dlna\/cover\/([^/?#]+?)\.jpg(?:[?#]|$)/.exec(
    artUrl,
  )?.[1];
  if (!encodedId) return artUrl;
  try {
    return sonoraApi.getCoverUrl(decodeURIComponent(encodedId), '512');
  } catch {
    return artUrl;
  }
}
