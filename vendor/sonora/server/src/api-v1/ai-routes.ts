import {
  type AdminAiResponse,
  type AiWishProgress,
  GenerateAiPlaylistRequestSchema,
  type Playlist,
  RemoveAiModelRequestSchema,
  type SmartPlaylist,
  type Track,
  type UpdateAdminAiRequest,
  UpdateAdminAiRequestSchema,
  ValidationError,
} from '@sonora/core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import crypto from 'node:crypto';
import { createAiModelLoader } from '../ai-model-loader.js';
import {
  AI_POOL_SIZE,
  AI_REVIEW_TIME_BUDGET_MS,
  aiCandidatePoolSize,
  chooseVaried,
  getAiPlaylistsStatus,
  mixUp,
  prepareAiModel,
  relaxedRankedQueries,
  reviewCandidatesWithLocalLlm,
  resolveAiLlmConfig,
  resolveEndpointUrl,
  translatePromptWithLocalLlm,
} from '../ai-playlists.js';
import {
  isSameModel,
  keepModelAwake,
  readAiEngine,
  removeModel,
} from '../ollama.js';
import { type ApiV1RouteContext, resolveAllowedLibraries } from './shared.js';

const SETTING_KEYS = {
  enabled: 'ai.enabled',
  baseUrl: 'ai.base_url',
  model: 'ai.model',
  timeoutMs: 'ai.timeout_ms',
  apiKey: 'ai.api_key',
  thoroughness: 'ai.thoroughness',
  keepAwake: 'ai.keep_awake',
} as const satisfies Record<keyof UpdateAdminAiRequest, string>;

/** Playlists aus Beschreibungen und die Einstellungen der lokalen KI. */
export function registerAiRoutes(ctx: ApiV1RouteContext): void {
  const {
    app,
    config,
    repos,
    authenticateRequest,
    requireAuth,
    requireAdmin,
    ensureCatalogAnalyzedIfIdle,
  } = ctx;
  const closing = new AbortController();
  const loader = createAiModelLoader({
    onLoaded: (model) => {
      app.log.info({ model }, 'AI model downloaded');
      if (resolveAiLlmConfig(config, repos).keepAwake === 'always') {
        void applyKeepAwake();
      }
    },
    onProblem: (model, detail) => {
      app.log.warn({ model, detail }, 'AI model download failed');
    },
  });

  /** Geprüfte Adresse ohne den Pfad der Chat-Schnittstelle. */
  async function resolveBaseUrl(
    llmConfig = resolveAiLlmConfig(config, repos),
  ): Promise<string> {
    const endpointUrl = await resolveEndpointUrl(llmConfig, config);
    return endpointUrl.replace(/\/chat\/completions$/, '');
  }

  /** Jede Anfrage stellt Ollamas Uhr auf fünf Minuten zurück; das hier stellt sie richtig. */
  async function applyKeepAwake(): Promise<void> {
    const { enabled, keepAwake, model } = resolveAiLlmConfig(config, repos);
    if (!enabled || keepAwake === 'short') return;
    try {
      const baseUrl = await resolveBaseUrl();
      await keepModelAwake(baseUrl, model, keepAwake, closing.signal);
    } catch {
      // Unbrauchbare Adresse: Der nächste Wunsch erklärt es.
    }
  }

  let waking: Promise<void> | null = null;
  /** Lädt das Modell schon, während jemand noch tippt. */
  function wakeModel(): Promise<void> {
    const { enabled, keepAwake, model } = resolveAiLlmConfig(config, repos);
    if (!enabled) return Promise.resolve();
    waking ??= resolveBaseUrl()
      .then(async (baseUrl) => {
        if ((await loader.ensure(baseUrl, model)) !== 'ready') return;
        await keepModelAwake(baseUrl, model, keepAwake, closing.signal);
      })
      .catch(() => {
        // Unbrauchbare Adresse: Der Wunsch selbst erklärt es.
      })
      .finally(() => {
        waking = null;
      });
    return waking;
  }

  /** Wünsche, die gerade beantwortet werden, je Nutzer der neueste. */
  const wishes = new Map<string, AiWishProgress>();
  function trackWish(userId: string, reply: FastifyReply) {
    let current: AiWishProgress | null = null;
    let isClosed = false;
    reply.raw.once('close', () => {
      isClosed = true;
      if (wishes.get(userId) === current) wishes.delete(userId);
    });
    return (step: Partial<AiWishProgress>) => {
      if (isClosed) return;
      current = {
        phase: 'waking',
        name: null,
        found: null,
        coverIds: [],
        ...step,
      };
      wishes.set(userId, current);
    };
  }

  app.addHook('onListen', async () => {
    void prepareAiModel({ config, repos, loader }).then(async () => {
      if (closing.signal.aborted) return;
      const { keepAwake } = resolveAiLlmConfig(config, repos);
      if (keepAwake === 'always' && !loader.getDownload()) {
        await applyKeepAwake();
      }
    });
  });
  app.addHook('onClose', async () => {
    loader.close();
    closing.abort();
  });

  app.get(
    '/api/v1/ai-playlists/status',
    { preHandler: requireAuth },
    async (request, reply) => {
      const status = getAiPlaylistsStatus(config, repos, loader);
      const wish = wishes.get(authenticateRequest(request).user.id) ?? null;
      return reply.status(200).send({ ...status, wish });
    },
  );

  app.post(
    '/api/v1/ai-playlists/wake',
    { preHandler: requireAuth },
    async (_request, reply) => {
      void wakeModel();
      return reply.status(202).send({ status: 'ok' });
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
      const report = trackWish(authCtx.user.id, reply);
      report({ phase: 'waking' });

      // Von einer langsamen Platte dauert das Laden; die Wartezeit der KI soll
      // erst danach beginnen.
      await wakeModel();
      report({ phase: 'reading' });
      const startedAt = Date.now();
      const { translation: rawTranslation, promptInjectionFiltered } =
        await translatePromptWithLocalLlm({
          prompt: parsed.data.prompt,
          limit: parsed.data.limit,
          libraryIds: allowedLibraryIds,
          config,
          repos,
          loader,
        });
      const { thoroughness } = resolveAiLlmConfig(config, repos);
      const mayReview =
        thoroughness === 'thorough' ||
        (thoroughness === 'auto' &&
          Date.now() - startedAt < AI_REVIEW_TIME_BUDGET_MS);

      // Step 1: the database builds a larger shortlist from the translated filters.
      const { limit, prompt } = parsed.data;
      const withinAllowedLibraries = (list: Track[]): Track[] =>
        allowedLibraryIds === null
          ? list
          : list.filter((t) => allowedLibraryIds.includes(t.libraryId));
      let translation = rawTranslation;
      // A saved smart playlist keeps its live rules, so its preview stays rule-ordered.
      const keepRuleOrder =
        translation.strategy.kind === 'smart_rules' &&
        parsed.data.saveAs === 'smart_playlist';
      // Every wish gets its own mix, even the same one twice.
      const seed = crypto.randomUUID();
      let candidates = withinAllowedLibraries(
        translation.strategy.kind === 'smart_rules'
          ? repos.smartPlaylists.evaluateRules(
              authCtx.user.id,
              keepRuleOrder
                ? translation.strategy.rules
                : { ...translation.strategy.rules, limit: AI_POOL_SIZE },
              keepRuleOrder ? undefined : seed,
            )
          : repos.aiPlaylists.evaluateRankedQuery(
              authCtx.user.id,
              { ...translation.strategy.query, limit: AI_POOL_SIZE },
              seed,
            ),
      );
      if (
        translation.strategy.kind === 'ranked_query' &&
        candidates.length < Math.ceil(limit / 2)
      ) {
        // Drop hard filters the model may have set without being asked.
        for (const relaxed of relaxedRankedQueries(
          translation.strategy.query,
        )) {
          const more = withinAllowedLibraries(
            repos.aiPlaylists.evaluateRankedQuery(
              authCtx.user.id,
              { ...relaxed, limit: AI_POOL_SIZE },
              seed,
            ),
          );
          if (more.length > candidates.length) {
            candidates = more;
            translation = {
              ...translation,
              strategy: { kind: 'ranked_query', query: relaxed },
            };
          }
          if (candidates.length >= Math.ceil(limit / 2)) break;
        }
      }

      // Step 2: the LLM strikes out what does not suit the wish.
      const { strategy } = translation;
      const wish = {
        text: prompt,
        artistNames:
          strategy.kind === 'ranked_query' ? strategy.query.artistNames : [],
      };
      const isMostPlayed =
        strategy.kind === 'ranked_query' &&
        strategy.query.sortBy === 'play_count_desc';
      const choose = (from: readonly Track[], count: number) =>
        keepRuleOrder || isMostPlayed
          ? from.slice(0, count)
          : chooseVaried(from, count, wish);
      const shortlist = choose(candidates, aiCandidatePoolSize(limit));
      report({
        phase: 'choosing',
        name: translation.name,
        found: shortlist.length,
        coverIds: [
          ...new Set(
            shortlist
              .filter((track) => track.coverArtPath)
              .map((track) => track.albumId ?? track.id),
          ),
        ].slice(0, 24),
      });
      const reviewed =
        !keepRuleOrder && mayReview
          ? await reviewCandidatesWithLocalLlm({
              prompt,
              candidates: shortlist,
              limit,
              config,
              repos,
              loader,
              onFailure: (reason) => {
                request.log.warn(
                  { reason },
                  'AI playlist review skipped; keeping the database selection',
                );
              },
            })
          : null;
      void applyKeepAwake();
      const chosen = choose(reviewed ?? candidates, limit);
      if (reviewed && chosen.length < limit) {
        // The rest of the pool fits by genre and sound, it was just not on the list.
        const listed = new Set(shortlist.map((track) => track.id));
        const others = candidates.filter((track) => !listed.has(track.id));
        chosen.push(...choose(others, limit - chosen.length));
      }
      const tracks = keepRuleOrder ? chosen : mixUp(chosen);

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
        reranked: reviewed !== null,
      });
    },
  );

  async function describeAi(): Promise<AdminAiResponse> {
    const { apiKey, ...llmConfig } = resolveAiLlmConfig(config, repos);
    const state = await resolveBaseUrl()
      .then((baseUrl) => readAiEngine(baseUrl, apiKey))
      .catch(() => null);
    const download = llmConfig.enabled ? loader.getDownload() : null;
    return {
      ...llmConfig,
      hasApiKey: apiKey.length > 0,
      engine: state?.engine ?? { kind: 'unreachable', version: null },
      models: state?.models ?? [],
      awake:
        state?.running.some((name) => isSameModel(name, llmConfig.model)) ??
        false,
      download: download ? { percent: download.percent } : null,
      problem: llmConfig.enabled ? loader.getProblem() : null,
    };
  }

  function audit(request: FastifyRequest, action: string, targetId: string) {
    repos.auditLog.append({
      actorUserId: authenticateRequest(request).user.id,
      action,
      targetType: 'setting',
      targetId,
      ipAddress: request.ip,
    });
  }

  app.get(
    '/api/v1/admin/ai',
    { preHandler: requireAdmin },
    async (_request, reply) => reply.status(200).send(await describeAi()),
  );

  app.patch(
    '/api/v1/admin/ai',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const parsed = UpdateAdminAiRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          'Diese Einstellung der KI ist ungültig. Prüfe die Eingabe.',
        );
      }
      const before = resolveAiLlmConfig(config, repos);
      if (parsed.data.baseUrl !== undefined) {
        await resolveBaseUrl({
          ...before,
          baseUrl: parsed.data.baseUrl.replace(/\/+$/, ''),
        });
      }
      const { id: userId } = authenticateRequest(request).user;
      for (const [name, key] of Object.entries(SETTING_KEYS)) {
        const value = parsed.data[name as keyof UpdateAdminAiRequest];
        if (value === undefined) continue;
        repos.settings.setSetting(key, value, userId);
        audit(request, 'admin.setting_updated', key);
      }

      const after = resolveAiLlmConfig(config, repos);
      const isReplaced =
        before.model !== after.model || before.baseUrl !== after.baseUrl;
      if (before.enabled && (!after.enabled || isReplaced)) {
        // Das alte Modell soll keinen Arbeitsspeicher mehr belegen.
        const oldBaseUrl = await resolveBaseUrl(before).catch(() => null);
        const state = oldBaseUrl ? await readAiEngine(oldBaseUrl, '') : null;
        if (
          oldBaseUrl &&
          state?.running.some((name) => isSameModel(name, before.model))
        ) {
          await keepModelAwake(
            oldBaseUrl,
            before.model,
            'release',
            closing.signal,
          );
        }
      }
      if (!after.enabled) {
        loader.stop();
      } else {
        const baseUrl = await resolveBaseUrl(after);
        const state = await loader.ensure(baseUrl, after.model);
        if (state === 'ready' && after.keepAwake === 'always') {
          // Laden dauert, darauf wartet die Oberfläche nicht.
          void applyKeepAwake();
        } else if (state === 'ready' && before.keepAwake !== after.keepAwake) {
          const { running } = await readAiEngine(baseUrl, '');
          if (running.some((name) => isSameModel(name, after.model))) {
            await keepModelAwake(
              baseUrl,
              after.model,
              after.keepAwake,
              closing.signal,
            );
          }
        }
      }
      return reply.status(200).send(await describeAi());
    },
  );

  app.post(
    '/api/v1/admin/ai/models/remove',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const parsed = RemoveAiModelRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) throw new ValidationError('Es fehlt das Modell.');
      const { model } = parsed.data;
      const { enabled, model: current } = resolveAiLlmConfig(config, repos);
      if (enabled && isSameModel(model, current)) {
        throw new ValidationError(
          'Dieses Modell ist gerade in Gebrauch. Wähle zuerst ein anderes.',
        );
      }
      await removeModel(await resolveBaseUrl(), model);
      audit(request, 'admin.ai_model_removed', model);
      return reply.status(200).send(await describeAi());
    },
  );
}
