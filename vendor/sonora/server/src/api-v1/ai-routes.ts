import {
  type AdminAiResponse,
  type AiEngineChoice,
  type AiWishProgress,
  AnswerAiQuestionRequestSchema,
  GenerateAiPlaylistRequestSchema,
  RefineAiPlaylistRequestSchema,
  RemoveAiModelRequestSchema,
  type UpdateAdminAiRequest,
  UpdateAdminAiRequestSchema,
  ValidationError,
} from '@sonora/core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { createServerAsk, resolveEndpointUrl } from '../ai-chat.js';
import { resolveAiLlmConfig } from '../ai-config.js';
import { createAiModelLoader } from '../ai-model-loader.js';
import { getAiPlaylistsStatus, prepareAiModel } from '../ai-playlists.js';
import { AiQuestionDesk } from '../ai-questions.js';
import { type AiJob, createAiWorkshop } from '../ai-workshop.js';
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
  function trackWish(userId: string) {
    let current: AiWishProgress | null = null;
    let isOver = false;
    return {
      report(step: Partial<AiWishProgress>) {
        if (isOver) return;
        current = {
          phase: 'waking',
          name: null,
          found: null,
          coverIds: [],
          ...step,
        };
        wishes.set(userId, current);
      },
      end() {
        isOver = true;
        if (wishes.get(userId) === current) wishes.delete(userId);
      },
    };
  }

  const workshop = createAiWorkshop(repos);
  const questions = new AiQuestionDesk();
  const askServer = createServerAsk({ config, repos, loader });

  /** Lässt die KI des Servers arbeiten oder reicht ihre Fragen an die App weiter. */
  async function answerWith(
    request: FastifyRequest,
    reply: FastifyReply,
    engine: AiEngineChoice | undefined,
    work: (job: AiJob) => Promise<unknown>,
  ): Promise<unknown> {
    const { user } = authenticateRequest(request);
    ensureCatalogAnalyzedIfIdle();
    const { report, end } = trackWish(user.id);
    const base = {
      userId: user.id,
      libraryIds: resolveAllowedLibraries(repos, user),
      report,
      log: request.log,
    };
    if (engine === 'client') {
      report({ phase: 'reading' });
      return questions.start(user.id, (ask) =>
        work({ ...base, ask, thoroughness: 'auto' }).finally(end),
      );
    }
    reply.raw.once('close', end);
    report({ phase: 'waking' });
    // Von einer langsamen Platte dauert das Laden; die Wartezeit der KI soll
    // erst danach beginnen.
    await wakeModel();
    report({ phase: 'reading' });
    const { thoroughness } = resolveAiLlmConfig(config, repos);
    const result = await work({ ...base, ask: askServer, thoroughness });
    void applyKeepAwake();
    return result;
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
    questions.close();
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
      const parsed = GenerateAiPlaylistRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }
      return answerWith(request, reply, parsed.data.engine, (job) =>
        workshop.generate(parsed.data, job),
      );
    },
  );

  app.post(
    '/api/v1/ai-playlists/refine',
    { preHandler: requireAuth },
    async (request, reply) => {
      const parsed = RefineAiPlaylistRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          'Diese Änderung ist unvollständig. Sag in ein paar Worten, was anders werden soll.',
        );
      }
      return answerWith(request, reply, parsed.data.engine, (job) =>
        workshop.refine(parsed.data, job),
      );
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/ai-playlists/questions/:id/answer',
    { preHandler: requireAuth },
    async (request) => {
      const parsed = AnswerAiQuestionRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError('Diese Antwort der KI ist unvollständig.');
      }
      return questions.answer(
        authenticateRequest(request).user.id,
        request.params.id,
        parsed.data,
      );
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
