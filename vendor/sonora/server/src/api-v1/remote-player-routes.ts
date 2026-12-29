import {
  NotFoundError,
  REMOTE_PLAYER_ID_PREFIX,
  RemotePlayerIdSchema,
  RemotePlayerNameSchema,
  type RemotePlayerOrder,
  RemotePlayerReportSchema,
  type Track,
  type UpnpCastQueueRequestSchema,
  type UpnpCastRequest,
  type UpnpCommandRequest,
  type UpnpRendererStatus,
  type UpnpUpdateQueueRequest,
  type User,
  ValidationError,
} from '@sonora/core';
import type { FastifyRequest } from 'fastify';
import type { AuthContext } from '../auth.js';
import { nameSender, type RemotePlayerCatalog } from '../remote-players.js';
import {
  type ApiV1RouteContext,
  assertTrackLibraryAccess,
  resolveAllowedLibraries,
} from './shared.js';

/** Is this one of the user's own Sonora apps instead of a UPnP device? */
export function isRemotePlayer(rendererId: string): boolean {
  return rendererId.startsWith(REMOTE_PLAYER_ID_PREFIX);
}

export function createRemotePlayerCatalog(
  repos: ApiV1RouteContext['repos'],
): RemotePlayerCatalog {
  return {
    describeTrack: (userId, trackId) => {
      const allowed = resolveAllowedLibraries(
        repos,
        repos.users.getUserById(userId),
      );
      const track = repos.catalog
        .getActiveEnabledTracksByIds([trackId])
        .get(trackId);
      return track && (!allowed || allowed.includes(track.libraryId))
        ? {
            title: track.title,
            artist: track.artistName ?? null,
            album: track.albumTitle ?? null,
            durationSec: Math.round(track.durationMs / 1000),
          }
        : null;
    },
    describeStation: (stationId) => {
      try {
        return repos.radioStations.getById(stationId);
      } catch (error) {
        if (error instanceof NotFoundError) return null;
        throw error;
      }
    },
  };
}

function parseId(id: string): string {
  const parsed = RemotePlayerIdSchema.safeParse(id);
  if (!parsed.success) throw new ValidationError('Ungültige Kennung');
  return parsed.data;
}

/** Asks again whether the sign-in that opened a stream still holds. */
function createSignInCheck(
  { app, repos }: ApiV1RouteContext,
  { user, session, apiKey }: AuthContext,
): () => boolean {
  return () => {
    try {
      const isValid = session
        ? repos.sessions.findActiveByTokenHash(session.tokenHash) !== null
        : apiKey !== undefined &&
          repos.apiKeys.findActiveByKeyHash(apiKey.keyHash) !== null;
      return isValid && repos.users.getUserById(user.id).isActive;
    } catch (error) {
      // Runs from a timer, where nothing may be thrown: When in doubt, end it.
      app.log.warn({ err: error }, 'Could not check a speaker sign-in');
      return false;
    }
  };
}

/** Titles in the given order, only when the user may hear all of them. */
function resolveTracks(
  { repos }: ApiV1RouteContext,
  user: User,
  trackIds: readonly string[],
): Track[] {
  const allowed = resolveAllowedLibraries(repos, user);
  const known = repos.catalog.getActiveEnabledTracksByIds(trackIds);
  return trackIds.map((trackId) => {
    const track = known.get(trackId);
    if (!track) throw new NotFoundError('Ein Titel ist nicht mehr da');
    assertTrackLibraryAccess(allowed, track.libraryId);
    return track;
  });
}

/** Passes orders from the renderer endpoints on to the user's own apps. */
export function createRemotePlayerRemote(ctx: ApiV1RouteContext) {
  const { remotePlayers, repos } = ctx;
  const send = (
    request: FastifyRequest,
    user: User,
    id: string,
    order: RemotePlayerOrder,
  ): Promise<UpnpRendererStatus> =>
    remotePlayers.order(
      user.id,
      id,
      nameSender(request.headers['user-agent']),
      order,
    );
  return {
    cast: (
      request: FastifyRequest,
      user: User,
      id: string,
      wanted: UpnpCastRequest,
    ) =>
      send(
        request,
        user,
        id,
        wanted.radioStationId
          ? {
              type: 'radio',
              station: repos.radioStations.getById(wanted.radioStationId),
            }
          : {
              type: 'queue',
              tracks: resolveTracks(
                ctx,
                user,
                wanted.trackId ? [wanted.trackId] : [],
              ),
              startIndex: 0,
              positionSec: 0,
              autoPlay: wanted.autoPlay,
              repeat: 'off',
              shuffle: false,
            },
      ),
    castQueue: (
      request: FastifyRequest,
      user: User,
      id: string,
      wanted: ReturnType<typeof UpnpCastQueueRequestSchema.parse>,
    ) =>
      send(request, user, id, {
        type: 'queue',
        tracks: resolveTracks(ctx, user, wanted.trackIds),
        startIndex: Math.min(wanted.startIndex, wanted.trackIds.length - 1),
        positionSec: wanted.positionSec,
        autoPlay: wanted.autoPlay,
        repeat: wanted.repeat,
        shuffle: wanted.shuffle,
      }),
    updateQueue: (
      request: FastifyRequest,
      user: User,
      id: string,
      wanted: UpnpUpdateQueueRequest,
    ) =>
      send(request, user, id, {
        type: 'update',
        tracks: resolveTracks(ctx, user, wanted.trackIds),
        currentIndex: Math.min(wanted.currentIndex, wanted.trackIds.length - 1),
        repeat: wanted.repeat,
        shuffle: wanted.shuffle,
      }),
    command: (
      request: FastifyRequest,
      user: User,
      id: string,
      command: UpnpCommandRequest,
    ) => send(request, user, id, { type: 'command', command }),
  };
}

/** Where an app offers itself as a speaker and reports what it plays. */
export function registerRemotePlayerRoutes(ctx: ApiV1RouteContext): void {
  const { app, authenticateRequest, requireAuth, remotePlayers } = ctx;

  app.get<{ Params: { id: string }; Querystring: { name?: string } }>(
    '/api/v1/remote-players/:id/orders',
    { preHandler: requireAuth },
    async (request, reply) => {
      const auth = authenticateRequest(request);
      const id = parseId(request.params.id);
      const name = RemotePlayerNameSchema.safeParse(request.query.name);
      if (!name.success) throw new ValidationError('Es fehlt ein Name');
      remotePlayers.connect({
        id,
        userId: auth.user.id,
        name: name.data,
        ipAddress: request.ip,
        stream: reply.raw,
        isSignedIn: createSignInCheck(ctx, auth),
      });
      return reply.hijack();
    },
  );

  app.put<{ Params: { id: string } }>(
    '/api/v1/remote-players/:id/report',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { user } = authenticateRequest(request);
      const parsed = RemotePlayerReportSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues[0]?.message ?? 'Ungültige Meldung',
        );
      }
      const needsQueue = remotePlayers.report(
        user.id,
        parseId(request.params.id),
        parsed.data,
      );
      return reply.status(200).send({ needsQueue });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/remote-players/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { user } = authenticateRequest(request);
      remotePlayers.disconnect(user.id, parseId(request.params.id));
      return reply.status(200).send({ closed: true });
    },
  );
}
