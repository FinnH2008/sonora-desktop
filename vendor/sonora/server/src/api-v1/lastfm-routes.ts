import { UpdateLastfmRequestSchema, ValidationError } from '@sonora/core';
import {
  finishLastfmLogin,
  flushLastfmQueue,
  getLastfmStatus,
  startLastfmLogin,
} from '../lastfm.js';
import type { ApiV1RouteContext } from './shared.js';

export function registerLastfmRoutes(ctx: ApiV1RouteContext): void {
  const { app, repos, config, authenticateRequest, requireAuth } = ctx;
  const context = { config, repos };

  app.get(
    '/api/v1/lastfm',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { user } = authenticateRequest(request);
      return reply.status(200).send(getLastfmStatus(user.id, repos));
    },
  );

  app.post(
    '/api/v1/lastfm/connect',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { user } = authenticateRequest(request);
      const url = await startLastfmLogin(user.id, context);
      return reply.status(200).send({ url });
    },
  );

  app.post(
    '/api/v1/lastfm/finish',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { user } = authenticateRequest(request);
      await finishLastfmLogin(user.id, context);
      return reply.status(200).send(getLastfmStatus(user.id, repos));
    },
  );

  app.put(
    '/api/v1/lastfm',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { user } = authenticateRequest(request);
      const parsed = UpdateLastfmRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError('Es fehlt, ob gesendet werden soll.');
      }
      repos.lastfm.save(user.id, { enabled: parsed.data.enabled });
      return reply.status(200).send(getLastfmStatus(user.id, repos));
    },
  );

  app.post(
    '/api/v1/lastfm/flush',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { user } = authenticateRequest(request);
      const result = await flushLastfmQueue(context, user.id);
      return reply.status(200).send(result);
    },
  );

  app.delete(
    '/api/v1/lastfm',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { user } = authenticateRequest(request);
      repos.lastfm.remove(user.id);
      return reply.status(200).send(getLastfmStatus(user.id, repos));
    },
  );
}
