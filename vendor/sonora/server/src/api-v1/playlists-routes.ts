import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AddPlaylistTrackRequestSchema,
  BuildMixRequestSchema,
  CreatePlaylistRequestSchema,
  CreateSmartPlaylistRequestSchema,
  ForbiddenError,
  GalaxyQuerySchema,
  OccasionIdSchema,
  GenerateAiPlaylistRequestSchema,
  ImportM3uPlaylistRequestSchema,
  NotFoundError,
  type Playlist,
  type PlaylistDetailEntry,
  PreviewSmartPlaylistRequestSchema,
  RadioQuerySchema,
  ReorderPlaylistTracksRequestSchema,
  type SmartPlaylist,
  SonicJourneyRequestSchema,
  type Track,
  UpdatePlaylistRequestSchema,
  UpdateSmartPlaylistRequestSchema,
  ValidationError,
} from '@sonora/core';
import { createAiModelLoader } from '../ai-model-loader.js';
import {
  AI_RERANK_TIME_BUDGET_MS,
  aiCandidatePoolSize,
  getAiPlaylistsStatus,
  prepareAiModel,
  relaxedRankedQueries,
  rerankCandidatesWithLocalLlm,
  translatePromptWithLocalLlm,
  varyArtists,
} from '../ai-playlists.js';
import { buildAttachmentContentDisposition } from '../stream.js';
import {
  type ApiV1RouteContext,
  assertTrackLibraryAccess,
  resolveAllowedLibraries,
} from './shared.js';

export function registerPlaylistsAndDiscoveryRoutes(
  ctx: ApiV1RouteContext,
): void {
  const {
    app,
    config,
    repos,
    authenticateRequest,
    requireAuth,
    ensureCatalogAnalyzedIfIdle,
  } = ctx;

  // Radio & Mix Builder (Prompt 13)
  app.get<{ Params: { id: string } }>(
    '/api/v1/tracks/:id/radio',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsedQuery = RadioQuerySchema.safeParse(request.query ?? {});
      if (!parsedQuery.success) {
        throw new ValidationError(
          parsedQuery.error.issues.map((i) => i.message).join('; '),
        );
      }

      const track = repos.catalog.getActiveEnabledTrackById(request.params.id);
      assertTrackLibraryAccess(allowedLibraryIds, track.libraryId);

      ensureCatalogAnalyzedIfIdle();

      const radioQueue = repos.radio.buildTrackRadio(
        track.id,
        parsedQuery.data.limit,
        allowedLibraryIds,
      );
      return reply.status(200).send(radioQueue);
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/albums/:id/radio',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsedQuery = RadioQuerySchema.safeParse(request.query ?? {});
      if (!parsedQuery.success) {
        throw new ValidationError(
          parsedQuery.error.issues.map((i) => i.message).join('; '),
        );
      }

      const album = repos.catalog.getAlbumById(request.params.id);
      if (
        repos.catalog.hasAnyTracksForAlbum(album.id) &&
        !repos.catalog.hasActiveEnabledTracksForAlbum(album.id)
      ) {
        throw new NotFoundError('Dieses Album gibt es nicht mehr.');
      }
      if (
        allowedLibraryIds !== null &&
        !repos.catalog.hasActiveEnabledTracksForAlbum(
          album.id,
          allowedLibraryIds,
        )
      ) {
        throw new ForbiddenError(
          'Für diese Bibliothek hast du keinen Zugriff.',
        );
      }

      ensureCatalogAnalyzedIfIdle();

      const radioQueue = repos.radio.buildAlbumRadio(
        album.id,
        parsedQuery.data.limit,
      );
      if (allowedLibraryIds === null) {
        return reply.status(200).send(radioQueue);
      }
      return reply.status(200).send({
        ...radioQueue,
        items: radioQueue.items.filter((item) =>
          allowedLibraryIds.includes(item.track.libraryId),
        ),
      });
    },
  );

  app.post(
    '/api/v1/mix/build',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsed = BuildMixRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      if (allowedLibraryIds !== null) {
        for (const albumId of parsed.data.albumIds) {
          if (
            !repos.catalog.hasActiveEnabledTracksForAlbum(
              albumId,
              allowedLibraryIds,
            )
          ) {
            throw new ForbiddenError(
              'Für diese Bibliothek hast du keinen Zugriff.',
            );
          }
        }
        for (const artistId of parsed.data.artistIds) {
          if (
            !repos.catalog.hasActiveEnabledTracksForArtist(
              artistId,
              allowedLibraryIds,
            )
          ) {
            throw new ForbiddenError(
              'Für diese Bibliothek hast du keinen Zugriff.',
            );
          }
        }
      }

      ensureCatalogAnalyzedIfIdle();

      const mixResult = repos.radio.buildMix(parsed.data);
      if (allowedLibraryIds === null) {
        return reply.status(200).send(mixResult);
      }
      return reply.status(200).send({
        ...mixResult,
        items: mixResult.items.filter((item) =>
          allowedLibraryIds.includes(item.track.libraryId),
        ),
      });
    },
  );

  app.post(
    '/api/v1/mix/journey',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsed = SonicJourneyRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const startTrack = repos.catalog.getActiveEnabledTrackById(
        parsed.data.startTrackId,
      );
      const endTrack = repos.catalog.getActiveEnabledTrackById(
        parsed.data.endTrackId,
      );
      assertTrackLibraryAccess(allowedLibraryIds, startTrack.libraryId);
      assertTrackLibraryAccess(allowedLibraryIds, endTrack.libraryId);

      ensureCatalogAnalyzedIfIdle();

      const journey = repos.radio.buildSonicJourney(
        parsed.data.startTrackId,
        parsed.data.endTrackId,
        parsed.data.steps,
      );
      if (allowedLibraryIds === null) {
        return reply.status(200).send(journey);
      }
      return reply.status(200).send({
        ...journey,
        items: journey.items.filter((item) =>
          allowedLibraryIds.includes(item.track.libraryId),
        ),
      });
    },
  );

  const DiscoveryHubsQuerySchema = z.object({
    libraryId: z.string().trim().min(1).optional(),
  });

  app.get(
    '/api/v1/discover/hubs',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsedQuery = DiscoveryHubsQuerySchema.safeParse(
        request.query ?? {},
      );
      if (!parsedQuery.success) {
        throw new ValidationError(
          parsedQuery.error.issues.map((i) => i.message).join('; '),
        );
      }

      const allowedLibraryIds = resolveAllowedLibraries(
        repos,
        authCtx.user,
        parsedQuery.data.libraryId,
      );
      ensureCatalogAnalyzedIfIdle();

      const hubs = repos.radio.getDiscoveryHubs(
        authCtx.user.id,
        parsedQuery.data.libraryId,
        allowedLibraryIds,
      );
      return reply.status(200).send(hubs);
    },
  );

  const occasionScope = (request: FastifyRequest) => {
    const authCtx = authenticateRequest(request);
    const parsedQuery = GalaxyQuerySchema.safeParse(request.query ?? {});
    if (!parsedQuery.success) {
      throw new ValidationError('Diese Mediathek gibt es nicht.');
    }
    const { libraryId } = parsedQuery.data;
    return {
      libraryId,
      allowedLibraryIds: resolveAllowedLibraries(
        repos,
        authCtx.user,
        libraryId,
      ),
      day: new Date().toISOString().slice(0, 10),
    };
  };

  app.get(
    '/api/v1/occasions',
    { preHandler: requireAuth },
    async (request, reply) =>
      reply
        .status(200)
        .send({ occasions: repos.occasions.list(occasionScope(request)) }),
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/occasions/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const parsedId = OccasionIdSchema.safeParse(request.params.id);
      const detail = parsedId.success
        ? repos.occasions.get(parsedId.data, occasionScope(request))
        : null;
      if (!detail) throw new NotFoundError('Dieses Fest kennt Sonora nicht.');
      return reply.status(200).send(detail);
    },
  );

  app.get(
    '/api/v1/galaxy',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsedQuery = GalaxyQuerySchema.safeParse(request.query ?? {});
      if (!parsedQuery.success) {
        throw new ValidationError('Diese Mediathek gibt es nicht.');
      }
      const { libraryId } = parsedQuery.data;
      const allowedLibraryIds = resolveAllowedLibraries(
        repos,
        authCtx.user,
        libraryId,
      );
      ensureCatalogAnalyzedIfIdle();
      return reply
        .status(200)
        .send(await repos.galaxy.getMap(libraryId, allowedLibraryIds));
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/artists/:id/radio',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsedQuery = RadioQuerySchema.safeParse(request.query ?? {});
      if (!parsedQuery.success) {
        throw new ValidationError(
          parsedQuery.error.issues.map((i) => i.message).join('; '),
        );
      }

      if (
        allowedLibraryIds !== null &&
        !repos.catalog.hasActiveEnabledTracksForArtist(
          request.params.id,
          allowedLibraryIds,
        )
      ) {
        throw new ForbiddenError(
          'Für diese Bibliothek hast du keinen Zugriff.',
        );
      }

      ensureCatalogAnalyzedIfIdle();

      const radioQueue = repos.radio.buildArtistRadio(
        request.params.id,
        parsedQuery.data.limit,
      );
      if (allowedLibraryIds === null) {
        return reply.status(200).send(radioQueue);
      }
      return reply.status(200).send({
        ...radioQueue,
        items: radioQueue.items.filter((item) =>
          allowedLibraryIds.includes(item.track.libraryId),
        ),
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/genres/:id/radio',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsedQuery = RadioQuerySchema.safeParse(request.query ?? {});
      if (!parsedQuery.success) {
        throw new ValidationError(
          parsedQuery.error.issues.map((i) => i.message).join('; '),
        );
      }

      ensureCatalogAnalyzedIfIdle();

      const radioQueue = repos.radio.buildGenreRadio(
        request.params.id,
        parsedQuery.data.limit,
      );
      if (allowedLibraryIds === null) {
        return reply.status(200).send(radioQueue);
      }
      return reply.status(200).send({
        ...radioQueue,
        items: radioQueue.items.filter((item) =>
          allowedLibraryIds.includes(item.track.libraryId),
        ),
      });
    },
  );

  const DecadeParamSchema = z.object({
    decade: z.coerce.number().int().min(1800).max(2100),
  });

  app.get<{ Params: { decade: string } }>(
    '/api/v1/radio/decade/:decade',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsedParams = DecadeParamSchema.safeParse(request.params);
      if (!parsedParams.success) {
        throw new ValidationError(
          parsedParams.error.issues.map((i) => i.message).join('; '),
        );
      }
      const parsedQuery = RadioQuerySchema.safeParse(request.query ?? {});
      if (!parsedQuery.success) {
        throw new ValidationError(
          parsedQuery.error.issues.map((i) => i.message).join('; '),
        );
      }

      ensureCatalogAnalyzedIfIdle();

      const radioQueue = repos.radio.buildDecadeRadio(
        parsedParams.data.decade,
        parsedQuery.data.limit,
      );
      if (allowedLibraryIds === null) {
        return reply.status(200).send(radioQueue);
      }
      return reply.status(200).send({
        ...radioQueue,
        items: radioQueue.items.filter((item) =>
          allowedLibraryIds.includes(item.track.libraryId),
        ),
      });
    },
  );

  // Rule-Based Smart Playlists (safe parameterized SQL evaluation)
  app.get(
    '/api/v1/smart-playlists',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const smartPlaylists = repos.smartPlaylists.listAccessibleSmartPlaylists(
        authCtx.user.id,
      );
      return reply.status(200).send({ smartPlaylists });
    },
  );

  app.post(
    '/api/v1/smart-playlists/preview',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsed = PreviewSmartPlaylistRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      ensureCatalogAnalyzedIfIdle();

      const rawTracks = repos.smartPlaylists.evaluateRules(
        authCtx.user.id,
        parsed.data.rules,
      );
      const tracks =
        allowedLibraryIds === null
          ? rawTracks
          : rawTracks.filter((t) => allowedLibraryIds.includes(t.libraryId));
      return reply.status(200).send({ tracks });
    },
  );

  app.post(
    '/api/v1/smart-playlists',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsed = CreateSmartPlaylistRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      ensureCatalogAnalyzedIfIdle();

      const smartPlaylist = repos.smartPlaylists.createSmartPlaylist({
        ownerUserId: authCtx.user.id,
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        isPublic: parsed.data.isPublic,
        rules: parsed.data.rules,
      });

      const rawTracks = repos.smartPlaylists.evaluateRules(
        authCtx.user.id,
        smartPlaylist.rules,
      );
      const tracks =
        allowedLibraryIds === null
          ? rawTracks
          : rawTracks.filter((t) => allowedLibraryIds.includes(t.libraryId));

      return reply.status(201).send({
        smartPlaylist,
        tracks,
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/smart-playlists/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const smartPlaylist = repos.smartPlaylists.getSmartPlaylistById(
        request.params.id,
      );
      if (
        smartPlaylist.ownerUserId !== authCtx.user.id &&
        !smartPlaylist.isPublic
      ) {
        throw new ForbiddenError('Diese Playlist ist privat.');
      }

      ensureCatalogAnalyzedIfIdle();

      const rawTracks = repos.smartPlaylists.evaluateRules(
        authCtx.user.id,
        smartPlaylist.rules,
      );
      const tracks =
        allowedLibraryIds === null
          ? rawTracks
          : rawTracks.filter((t) => allowedLibraryIds.includes(t.libraryId));
      return reply.status(200).send({
        smartPlaylist,
        tracks,
      });
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/smart-playlists/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const existing = repos.smartPlaylists.getSmartPlaylistById(
        request.params.id,
      );
      if (existing.ownerUserId !== authCtx.user.id) {
        throw new ForbiddenError(
          'Nur wer die Playlist angelegt hat, kann sie ändern.',
        );
      }

      const parsed = UpdateSmartPlaylistRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const smartPlaylist = repos.smartPlaylists.updateSmartPlaylist(
        existing.id,
        parsed.data,
      );
      const rawTracks = repos.smartPlaylists.evaluateRules(
        authCtx.user.id,
        smartPlaylist.rules,
      );
      const tracks =
        allowedLibraryIds === null
          ? rawTracks
          : rawTracks.filter((t) => allowedLibraryIds.includes(t.libraryId));

      return reply.status(200).send({
        smartPlaylist,
        tracks,
      });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/smart-playlists/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const existing = repos.smartPlaylists.getSmartPlaylistById(
        request.params.id,
      );
      if (existing.ownerUserId !== authCtx.user.id) {
        throw new ForbiddenError(
          'Nur wer die Playlist angelegt hat, kann sie löschen.',
        );
      }

      repos.smartPlaylists.deleteSmartPlaylist(existing.id);
      return reply.status(200).send({ status: 'deleted' });
    },
  );

  // Natural-Language Playlists via Local LLM (Ollama / OpenAI-Compatible, off by default)
  const aiModelLoader = createAiModelLoader({
    onLoaded: (model) => {
      app.log.info({ model }, 'AI model downloaded');
    },
    onProblem: (model, detail) => {
      app.log.warn({ model, detail }, 'AI model download failed');
    },
  });
  app.addHook('onListen', async () => {
    void prepareAiModel({ config, repos, loader: aiModelLoader });
  });
  app.addHook('onClose', async () => {
    aiModelLoader.close();
  });

  app.get(
    '/api/v1/ai-playlists/status',
    { preHandler: requireAuth },
    async (_request, reply) => {
      const status = getAiPlaylistsStatus(config, repos, aiModelLoader);
      return reply.status(200).send(status);
    },
  );

  app.post(
    '/api/v1/ai-playlists/generate',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsed = GenerateAiPlaylistRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      ensureCatalogAnalyzedIfIdle();

      const startedAt = Date.now();
      const { translation: rawTranslation, promptInjectionFiltered } =
        await translatePromptWithLocalLlm({
          prompt: parsed.data.prompt,
          limit: parsed.data.limit,
          libraryIds: allowedLibraryIds,
          config,
          repos,
          loader: aiModelLoader,
        });
      const isQuickModel = Date.now() - startedAt < AI_RERANK_TIME_BUDGET_MS;

      // Step 1: the database builds a larger shortlist from the translated filters.
      const poolSize = aiCandidatePoolSize(parsed.data.limit);
      const withinAllowedLibraries = (list: Track[]): Track[] =>
        allowedLibraryIds === null
          ? list
          : list.filter((t) => allowedLibraryIds.includes(t.libraryId));
      let translation = rawTranslation;
      let candidates = withinAllowedLibraries(
        translation.strategy.kind === 'smart_rules'
          ? repos.smartPlaylists.evaluateRules(authCtx.user.id, {
              ...translation.strategy.rules,
              limit: poolSize,
            })
          : repos.aiPlaylists.evaluateRankedQuery(authCtx.user.id, {
              ...translation.strategy.query,
              limit: poolSize,
            }),
      );
      if (
        translation.strategy.kind === 'ranked_query' &&
        candidates.length < Math.ceil(parsed.data.limit / 2)
      ) {
        // Drop hard filters the model may have set without being asked.
        for (const relaxed of relaxedRankedQueries(
          translation.strategy.query,
        )) {
          const more = withinAllowedLibraries(
            repos.aiPlaylists.evaluateRankedQuery(authCtx.user.id, {
              ...relaxed,
              limit: poolSize,
            }),
          );
          if (more.length > candidates.length) {
            candidates = more;
            translation = {
              ...translation,
              strategy: { kind: 'ranked_query', query: relaxed },
            };
          }
          if (candidates.length >= Math.ceil(parsed.data.limit / 2)) break;
        }
      }

      // Step 2: the LLM picks and orders the best matches from that shortlist.
      // A saved smart playlist keeps its live rules, so its preview stays rule-ordered.
      const keepRuleOrder =
        translation.strategy.kind === 'smart_rules' &&
        parsed.data.saveAs === 'smart_playlist';
      const reranked =
        !keepRuleOrder && isQuickModel && candidates.length > parsed.data.limit
          ? await rerankCandidatesWithLocalLlm({
              prompt: parsed.data.prompt,
              candidates,
              limit: parsed.data.limit,
              config,
              repos,
              loader: aiModelLoader,
              onFailure: (reason) => {
                request.log.warn(
                  { reason },
                  'AI playlist re-ranking skipped; keeping database order',
                );
              },
            })
          : null;
      const wantsMix =
        translation.strategy.kind === 'ranked_query' &&
        translation.strategy.query.artistNames.length === 0 &&
        translation.strategy.query.sortBy !== 'play_count_desc';
      const tracks =
        reranked ??
        (wantsMix
          ? varyArtists(candidates, parsed.data.limit)
          : candidates.slice(0, parsed.data.limit));

      let savedPlaylist: Playlist | null = null;
      let savedSmartPlaylist: SmartPlaylist | null = null;

      if (parsed.data.saveAs === 'smart_playlist') {
        if (translation.strategy.kind === 'smart_rules') {
          savedSmartPlaylist = repos.smartPlaylists.createSmartPlaylist({
            ownerUserId: authCtx.user.id,
            name: translation.name,
            description: translation.explanation,
            isPublic: parsed.data.isPublic,
            rules: translation.strategy.rules,
          });
        } else {
          // Convert ranked_query into a standard playlist if user asked to save
          savedPlaylist = repos.playlists.createPlaylist({
            ownerUserId: authCtx.user.id,
            name: translation.name,
            description: translation.explanation,
            isPublic: parsed.data.isPublic,
          });
          if (tracks.length > 0) {
            repos.playlists.addTracksBatch(
              savedPlaylist.id,
              tracks.map((track) => track.id),
            );
          }
        }
      } else if (parsed.data.saveAs === 'playlist') {
        savedPlaylist = repos.playlists.createPlaylist({
          ownerUserId: authCtx.user.id,
          name: translation.name,
          description: translation.explanation,
          isPublic: parsed.data.isPublic,
        });
        if (tracks.length > 0) {
          repos.playlists.addTracksBatch(
            savedPlaylist.id,
            tracks.map((track) => track.id),
          );
        }
      }

      return reply.status(200).send({
        translation,
        tracks,
        savedPlaylist,
        savedSmartPlaylist,
        promptInjectionFiltered,
        reranked: reranked !== null,
      });
    },
  );

  // Playlists (multi-user ownership + public sharing)
  function buildPlaylistDetailEntries(
    playlistId: string,
    allowedLibraryIds: readonly string[] | null,
  ): PlaylistDetailEntry[] {
    const rawEntries = repos.playlists.listEntries(playlistId);
    const tracksById = repos.catalog.getActiveEnabledTracksByIds(
      rawEntries.map((entry) => entry.trackId),
    );
    const detailed: PlaylistDetailEntry[] = [];
    for (const entry of rawEntries) {
      const track = tracksById.get(entry.trackId);
      if (
        track &&
        (allowedLibraryIds === null ||
          allowedLibraryIds.includes(track.libraryId))
      ) {
        detailed.push({ entry, track });
      }
    }
    return detailed;
  }

  app.get(
    '/api/v1/playlists',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const playlists = repos.playlists.listAccessibleForUser(authCtx.user.id);
      return reply.status(200).send({ playlists });
    },
  );

  app.post(
    '/api/v1/playlists',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = CreatePlaylistRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const playlist = repos.playlists.createPlaylist({
        ownerUserId: authCtx.user.id,
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        isPublic: parsed.data.isPublic,
      });

      return reply.status(201).send({ playlist });
    },
  );

  app.post(
    '/api/v1/playlists/import-m3u',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = ImportM3uPlaylistRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const lines = parsed.data.m3uContent.split(/\r?\n/);
      let pendingExtInfDisplay: string | null = null;
      const matchedTrackIds: string[] = [];
      const unmatchedLines: string[] = [];

      for (const rawLine of lines) {
        const trimmed = rawLine.trim();
        if (!trimmed) {
          continue;
        }
        if (trimmed.startsWith('#')) {
          if (trimmed.toUpperCase().startsWith('#EXTINF:')) {
            const commaIdx = trimmed.indexOf(',');
            if (commaIdx !== -1) {
              const display = trimmed.slice(commaIdx + 1).trim();
              pendingExtInfDisplay = display.length > 0 ? display : null;
            }
          }
          continue;
        }

        let matched = repos.playlists.resolveTrackByM3uLine(trimmed);
        if (!matched && pendingExtInfDisplay) {
          matched = repos.playlists.resolveTrackByM3uLine(pendingExtInfDisplay);
        }
        pendingExtInfDisplay = null;

        if (matched) {
          matchedTrackIds.push(matched.id);
        } else {
          unmatchedLines.push(trimmed);
        }
      }

      const playlist = repos.playlists.createPlaylist({
        ownerUserId: authCtx.user.id,
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        isPublic: parsed.data.isPublic,
      });

      if (matchedTrackIds.length > 0) {
        repos.playlists.addTracksBatch(playlist.id, matchedTrackIds);
      }

      const refreshedPlaylist = repos.playlists.getPlaylistById(playlist.id);
      return reply.status(201).send({
        playlist: refreshedPlaylist,
        matchedCount: matchedTrackIds.length,
        unmatchedLines,
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/playlists/:id/export.m3u8',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const playlist = repos.playlists.getPlaylistById(request.params.id);
      if (playlist.ownerUserId !== authCtx.user.id && !playlist.isPublic) {
        throw new ForbiddenError('Diese Playlist ist privat.');
      }

      const entries = buildPlaylistDetailEntries(
        playlist.id,
        allowedLibraryIds,
      );
      const trackIds = entries.map((e) => e.track.id);
      const creditsByTrack = repos.catalog.getTrackArtistsBatch(trackIds);
      const primaryArtistIds = entries
        .map((e) => e.track.primaryArtistId)
        .filter((id): id is string => id !== null);
      const artistsById = repos.catalog.getArtistsByIds(primaryArtistIds);

      const m3uLines: string[] = ['#EXTM3U'];
      for (const { track } of entries) {
        const seconds = Math.max(0, Math.round(track.durationMs / 1000));
        const credits = creditsByTrack.get(track.id) ?? [];
        const rawArtist =
          credits.length > 0
            ? credits.map((c) => c.artistName).join(', ')
            : track.primaryArtistId
              ? (artistsById.get(track.primaryArtistId)?.name ??
                'Unknown Artist')
              : 'Unknown Artist';
        const safeArtist = rawArtist.replace(/[\r\n]/g, ' ').trim();
        const safeTitle = track.title.replace(/[\r\n]/g, ' ').trim();
        const safePath = track.filePath.replace(/[\r\n]/g, '');

        m3uLines.push(
          `#EXTINF:${String(seconds)},${safeArtist} - ${safeTitle}`,
        );
        m3uLines.push(safePath);
      }

      const safeFilenameBase = playlist.name
        .replace(/[\\/:*?"<>|\r\n]+/g, '_')
        .trim();
      const exportFilename = `${safeFilenameBase || 'playlist'}.m3u8`;

      reply.header('Content-Type', 'audio/x-mpegurl; charset=utf-8');
      reply.header(
        'Content-Disposition',
        buildAttachmentContentDisposition(exportFilename),
      );
      return reply.status(200).send(`${m3uLines.join('\n')}\n`);
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/playlists/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const playlist = repos.playlists.getPlaylistById(request.params.id);
      if (playlist.ownerUserId !== authCtx.user.id && !playlist.isPublic) {
        throw new ForbiddenError('Diese Playlist ist privat.');
      }

      const entries = buildPlaylistDetailEntries(
        playlist.id,
        allowedLibraryIds,
      );
      return reply.status(200).send({
        playlist,
        entries,
      });
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/playlists/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const playlist = repos.playlists.getPlaylistById(request.params.id);
      if (playlist.ownerUserId !== authCtx.user.id) {
        throw new ForbiddenError(
          'Nur wer die Playlist angelegt hat, kann sie ändern.',
        );
      }

      const parsed = UpdatePlaylistRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const updated = repos.playlists.updatePlaylist(playlist.id, parsed.data);
      return reply.status(200).send({ playlist: updated });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/playlists/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const playlist = repos.playlists.getPlaylistById(request.params.id);
      if (playlist.ownerUserId !== authCtx.user.id) {
        throw new ForbiddenError(
          'Nur wer die Playlist angelegt hat, kann sie löschen.',
        );
      }

      repos.playlists.deletePlaylist(playlist.id);
      return reply.status(200).send({ status: 'deleted' });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/playlists/:id/tracks',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const playlist = repos.playlists.getPlaylistById(request.params.id);
      if (playlist.ownerUserId !== authCtx.user.id) {
        throw new ForbiddenError(
          'Nur wer die Playlist angelegt hat, kann Titel hinzufügen.',
        );
      }

      const parsed = AddPlaylistTrackRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const track = repos.catalog.getActiveEnabledTrackById(
        parsed.data.trackId,
      );
      assertTrackLibraryAccess(allowedLibraryIds, track.libraryId);

      const entry = repos.playlists.addTrack(playlist.id, track.id);
      return reply.status(201).send({ entry, track });
    },
  );

  app.put<{ Params: { id: string } }>(
    '/api/v1/playlists/:id/tracks/order',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const playlist = repos.playlists.getPlaylistById(request.params.id);
      if (playlist.ownerUserId !== authCtx.user.id) {
        throw new ForbiddenError(
          'Nur wer die Playlist angelegt hat, kann sie sortieren.',
        );
      }

      const parsed = ReorderPlaylistTracksRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      repos.playlists.reorderEntries(playlist.id, parsed.data.entryIds);
      const refreshedPlaylist = repos.playlists.getPlaylistById(playlist.id);
      const entries = buildPlaylistDetailEntries(
        playlist.id,
        allowedLibraryIds,
      );

      return reply.status(200).send({
        playlist: refreshedPlaylist,
        entries,
      });
    },
  );

  app.delete<{ Params: { id: string; entryId: string } }>(
    '/api/v1/playlists/:id/tracks/:entryId',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const playlist = repos.playlists.getPlaylistById(request.params.id);
      if (playlist.ownerUserId !== authCtx.user.id) {
        throw new ForbiddenError(
          'Nur wer die Playlist angelegt hat, kann Titel entfernen.',
        );
      }

      repos.playlists.removeEntry(playlist.id, request.params.entryId);
      return reply.status(200).send({ status: 'removed' });
    },
  );
}
