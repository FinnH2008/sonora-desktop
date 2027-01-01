/**
 * Liefert Titel, Cover und Radio an Cast-Geräte. Anmelden können die sich
 * nicht: Der Schlüssel in der Adresse ist die Erlaubnis für genau dieses Stück.
 */
import { ForbiddenError, NotFoundError } from '@sonora/core';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { serveCoverArtReply } from '../cover-http.js';
import { isAllowedLanClientIp } from '../dlna.js';
import type { RadioRelayManager } from '../radio-relay.js';
import { serveTrackStream, verifySafeLibraryFilePath } from '../stream.js';
import type { CastMediaLinks, CastMediaTarget } from './media-links.js';

type StreamDeps = Pick<
  Parameters<typeof serveTrackStream>[0],
  | 'transcodeCache'
  | 'transcodeSemaphore'
  | 'ffmpegBinary'
  | 'activeLiveTranscodes'
  | 'enrichmentManager'
>;

export interface CastMediaRouteOptions extends StreamDeps {
  links: CastMediaLinks;
  repos: Parameters<typeof serveCoverArtReply>[0]['repos'];
  coverCacheDir: string;
  radioRelayManager: RadioRelayManager;
}

type TokenRequest = FastifyRequest<{ Params: { token: string } }>;

export function registerCastMediaRoutes(
  app: FastifyInstance,
  options: CastMediaRouteOptions,
): void {
  const { links, repos, coverCacheDir, radioRelayManager, ...stream } = options;

  const targetOf = (request: TokenRequest): CastMediaTarget => {
    if (!isAllowedLanClientIp(request.ip)) {
      throw new ForbiddenError('Nur im Heimnetz erreichbar');
    }
    const target = links.resolve(request.params.token);
    if (!target) throw new NotFoundError('Diese Adresse gilt nicht mehr');
    return target;
  };

  const handleMedia = async (request: TokenRequest, reply: FastifyReply) => {
    const target = targetOf(request);
    reply.header('Access-Control-Allow-Origin', '*');
    if (target.kind === 'radio') {
      return radioRelayManager.streamRadioStation({
        request,
        reply,
        station: repos.radioStations.getById(target.stationId),
        includeDlnaHeaders: false,
      });
    }
    if (target.kind !== 'track') {
      throw new NotFoundError('Diese Adresse gilt nicht mehr');
    }
    const track = repos.catalog.getActiveEnabledTrackById(target.trackId);
    const library = repos.libraries.getLibraryById(track.libraryId);
    return serveTrackStream({
      ...stream,
      request,
      reply,
      track,
      safeFilePath: verifySafeLibraryFilePath(track.filePath, library.rootPath),
      requestedFormat: target.format,
      download: false,
    });
  };

  const handleCover = async (request: TokenRequest, reply: FastifyReply) => {
    const target = targetOf(request);
    if (target.kind !== 'cover') {
      throw new NotFoundError('Diese Adresse gilt nicht mehr');
    }
    reply.header('Access-Control-Allow-Origin', '*');
    return serveCoverArtReply({
      request,
      reply,
      repos,
      coverCacheDir,
      entityId: target.entityId,
      size: '512',
    });
  };

  for (const [url, handler] of [
    ['/cast/media/:token', handleMedia],
    ['/cast/cover/:token', handleCover],
  ] as const) {
    app.route<{ Params: { token: string } }>({
      method: ['GET', 'HEAD'],
      url,
      handler,
    });
  }
}
