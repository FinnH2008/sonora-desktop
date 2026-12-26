import fs from 'node:fs';
import path from 'node:path';
import {
  FreeAudiobookSearchQuerySchema,
  NotFoundError,
  OpenFreeAudiobookRequestSchema,
  OpenPodcastRequestSchema,
  PodcastEpisodesQuerySchema,
  PodcastSearchQuerySchema,
  SaveSpokenProgressRequestSchema,
  SetAudiobookFolderRequestSchema,
  ValidationError,
} from '@sonora/core';
import { z } from 'zod';
import { serveCoverFileReply } from '../cover-http.js';
import { relayAudio, resolveSpokenMime } from '../spoken/relay.js';
import type { SpokenService } from '../spoken/service.js';
import {
  serveSeekableAudioFileAsync,
  verifySafeLibraryFilePath,
} from '../stream.js';
import type { ApiV1RouteContext } from './shared.js';

const CoverQuerySchema = z.object({
  size: z.enum(['128', '256', '512', 'original']).default('512'),
});
const ArtQuerySchema = z.object({ url: z.string().url().max(2048) });
const PartParamsSchema = z.object({
  id: z.string(),
  index: z.coerce.number().int().min(0).max(100_000),
});
/** Where search results have their pictures; nothing else goes through here. */
const ART_HOSTS = /^(?:[\w-]+\.)*mzstatic\.com$|^archive\.org$/;

function read<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value ?? {});
  if (parsed.success) return parsed.data;
  throw new ValidationError(
    parsed.error.issues.map(({ message }) => message).join('; '),
  );
}

export function registerSpokenRoutes(
  ctx: ApiV1RouteContext,
  spoken: SpokenService,
): void {
  const { app, config, repos, authenticateRequest, requireAuth, requireAdmin } =
    ctx;
  const base = '/api/v1/spoken';
  const open = { preHandler: requireAuth };
  type ById = { Params: { id: string } };

  app.get(`${base}/home`, open, async (request) =>
    spoken.home(authenticateRequest(request).user.id),
  );

  /** Asks every feed and the folder again, without waiting for the answers. */
  app.post(`${base}/refresh`, open, async (_request, reply) => {
    void spoken.shelf.scan();
    void spoken.feeds.checkDue();
    return reply.status(202).send({ status: 'started' });
  });

  app.put(`${base}/progress`, open, async (request) => {
    const { user } = authenticateRequest(request);
    const { kind, id, positionSec, isFinished } = read(
      SaveSpokenProgressRequestSchema,
      request.body,
    );
    const target = kind === 'book' ? repos.audiobooks : repos.podcasts;
    return {
      progress: target.saveProgress(id, user.id, positionSec, isFinished),
    };
  });

  app.get(`${base}/art`, open, async (request, reply) => {
    const { url } = read(ArtQuerySchema, request.query);
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'https:' || !ART_HOSTS.test(hostname)) {
      throw new ValidationError('Von dort zeigt Sonora keine Bilder.');
    }
    const { bytes, type } = await spoken.fetchArt(url);
    return reply
      .header('content-type', type)
      .header('cache-control', 'private, max-age=604800')
      .send(bytes);
  });

  // Podcasts

  app.get(`${base}/podcasts/search`, open, async (request) => {
    const { q } = read(PodcastSearchQuerySchema, request.query);
    return { items: await spoken.searchPodcasts(q) };
  });

  app.post(`${base}/podcasts`, open, async (request) => {
    const { user } = authenticateRequest(request);
    const id = await spoken.feeds.open(
      read(OpenPodcastRequestSchema, request.body),
    );
    return { podcast: repos.podcasts.getForUser(id, user.id) };
  });

  app.get<ById>(`${base}/podcasts/:id`, open, async (request) => {
    const { user } = authenticateRequest(request);
    const { id } = request.params;
    const page = read(PodcastEpisodesQuerySchema, request.query);
    const podcast = repos.podcasts.getForUser(id, user.id);
    return {
      podcast,
      episodes: repos.podcasts.listEpisodes(id, user.id, page),
      total: podcast.episodeCount,
    };
  });

  app.put<ById>(`${base}/podcasts/:id/subscription`, open, async (request) => {
    const { user } = authenticateRequest(request);
    const { id } = request.params;
    repos.podcasts.getForUser(id, user.id);
    repos.podcasts.subscribe(id, user.id);
    return { podcast: repos.podcasts.getForUser(id, user.id) };
  });

  app.delete<ById>(
    `${base}/podcasts/:id/subscription`,
    open,
    async (request) => {
      const { user } = authenticateRequest(request);
      const { id } = request.params;
      repos.podcasts.unsubscribe(id, user.id);
      return { podcast: repos.podcasts.getForUser(id, user.id) };
    },
  );

  app.get<ById>(`${base}/podcasts/:id/cover`, open, async (request, reply) => {
    const { size } = read(CoverQuerySchema, request.query);
    const filename = repos.podcasts.getFeedState(
      request.params.id,
    ).coverArtPath;
    if (!filename) throw new NotFoundError('Dafür gibt es kein Cover.');
    return serveCoverFileReply({
      request,
      reply,
      coverCacheDir: config.COVER_CACHE_DIR,
      filename,
      size,
    });
  });

  app.get<ById>(`${base}/episodes/:id`, open, async (request) => {
    const { user } = authenticateRequest(request);
    return { episode: repos.podcasts.getEpisode(request.params.id, user.id) };
  });

  app.get<ById>(`${base}/episodes/:id/audio`, open, async (request, reply) => {
    const { audioUrl, mimeType } = repos.podcasts.getEpisodeAudio(
      request.params.id,
    );
    return relayAudio(spoken.web, { url: audioUrl, mimeType }, request, reply);
  });

  // Hörbücher

  app.get(`${base}/books/search`, open, async (request) => {
    const query = read(FreeAudiobookSearchQuerySchema, request.query);
    return { items: await spoken.searchFreeBooks(query) };
  });

  app.post(`${base}/books`, open, async (request) => {
    const { user } = authenticateRequest(request);
    const { identifier } = read(OpenFreeAudiobookRequestSchema, request.body);
    const id = await spoken.openFreeBook(identifier);
    return { book: repos.audiobooks.getForUser(id, user.id) };
  });

  app.get<ById>(`${base}/books/:id`, open, async (request) => {
    const { user } = authenticateRequest(request);
    return { book: repos.audiobooks.getForUser(request.params.id, user.id) };
  });

  app.put<ById>(`${base}/books/:id/shelf`, open, async (request) => {
    const { user } = authenticateRequest(request);
    const { id } = request.params;
    repos.audiobooks.getForUser(id, user.id);
    repos.audiobooks.putOnShelf(id, user.id);
    return { book: repos.audiobooks.getForUser(id, user.id) };
  });

  app.delete<ById>(`${base}/books/:id/shelf`, open, async (request) => {
    const { user } = authenticateRequest(request);
    const { id } = request.params;
    repos.audiobooks.takeFromShelf(id, user.id);
    return { book: repos.audiobooks.getForUser(id, user.id) };
  });

  app.get<ById>(`${base}/books/:id/cover`, open, async (request, reply) => {
    const { size } = read(CoverQuerySchema, request.query);
    const filename = repos.audiobooks.getCover(request.params.id);
    if (!filename) throw new NotFoundError('Dafür gibt es kein Cover.');
    return serveCoverFileReply({
      request,
      reply,
      coverCacheDir: config.COVER_CACHE_DIR,
      filename,
      size,
    });
  });

  app.get(
    `${base}/books/:id/parts/:index/audio`,
    open,
    async (request, reply) => {
      const { id, index } = read(PartParamsSchema, request.params);
      const { source, location } = repos.audiobooks.getPart(id, index);
      if (source === 'librivox') {
        return relayAudio(spoken.web, { url: location }, request, reply);
      }
      const missing = () => {
        throw new NotFoundError('Die Datei dieses Hörbuchs ist nicht mehr da.');
      };
      const { folder } = spoken.shelf;
      const file = verifySafeLibraryFilePath(
        path.join(folder, location),
        folder,
      );
      const stat = await fs.promises.stat(file).catch(missing);
      return serveSeekableAudioFileAsync(
        request,
        reply,
        file,
        resolveSpokenMime(file),
        `"book-${id}-${String(index)}-${String(stat.size)}-${String(Math.trunc(stat.mtimeMs))}"`,
        stat.mtimeMs,
        missing,
      );
    },
  );

  app.put(`${base}/folder`, { preHandler: requireAdmin }, async (request) => {
    const { user } = authenticateRequest(request);
    const { path: folder } = read(
      SetAudiobookFolderRequestSchema,
      request.body,
    );
    await spoken.shelf.setFolder(folder, user.id);
    repos.auditLog.append({
      actorUserId: user.id,
      action: 'admin.audiobook_folder_changed',
      targetType: 'setting',
      ipAddress: request.ip,
      metadata: { path: spoken.shelf.folder },
    });
    return { folder: await spoken.shelf.describe() };
  });
}
