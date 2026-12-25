import fs from 'node:fs';
import type { Readable } from 'node:stream';
import type { BackupService } from '../backup.js';
import type { ApiV1RouteContext } from './shared.js';

const contentTypeOf = (id: string) =>
  id.endsWith('.gz') ? 'application/gzip' : 'application/vnd.sqlite3';

/** Backups hold password hashes and keys, so every route is for admins only. */
export function registerBackupRoutes(
  ctx: ApiV1RouteContext,
  backups: BackupService,
): void {
  const { app, repos, authenticateRequest, requireAdmin } = ctx;
  const log = (
    request: Parameters<typeof authenticateRequest>[0],
    action: string,
    targetId: string | null,
  ) => {
    repos.auditLog.append({
      actorUserId: authenticateRequest(request).user.id,
      action,
      targetType: 'backup',
      targetId,
      ipAddress: request.ip,
    });
  };

  app.get(
    '/api/v1/admin/backups',
    { preHandler: requireAdmin },
    async (_request, reply) =>
      reply.header('Cache-Control', 'no-store').send(await backups.status()),
  );

  // Answers at once; `job.progress` in the list tells how far it is.
  app.post(
    '/api/v1/admin/backups',
    { preHandler: requireAdmin },
    async (request, reply) => {
      backups.assertIdle();
      log(request, 'admin.backup_created', null);
      backups.save('manual').catch((err: unknown) => {
        backups.noteFailure(err);
        request.log.warn({ err }, 'Backup failed');
      });
      return reply.status(202).send(await backups.status());
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/admin/backups/:id/download',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const { id } = request.params;
      const file = await backups.locate(id);
      const { size } = await fs.promises.stat(file);
      log(request, 'admin.backup_downloaded', id);
      return reply
        .header('Content-Type', contentTypeOf(id))
        .header('Content-Length', size)
        .header(
          'Content-Disposition',
          `attachment; filename*=UTF-8''${encodeURIComponent(id)}`,
        )
        .header('Cache-Control', 'no-store')
        .send(fs.createReadStream(file));
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/admin/backups/:id',
    { preHandler: requireAdmin },
    async (request, reply) => {
      await backups.remove(request.params.id);
      log(request, 'admin.backup_deleted', request.params.id);
      return reply.send({ status: 'ok' });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/admin/backups/:id/restore',
    { preHandler: requireAdmin },
    async (request, reply) => {
      await backups.prepareRestore(request.params.id);
      request.log.warn(
        { backup: request.params.id },
        'Restoring a backup, Sonora restarts',
      );
      reply.raw.once('close', () => {
        backups.restart();
      });
      return reply.status(202).send({ status: 'restarting' });
    },
  );

  // Own scope: here a body of any size goes straight to disk.
  void app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser(
      ['application/octet-stream', 'application/gzip'],
      (_request, payload, done) => {
        done(null, payload);
      },
    );
    scope.post<{ Querystring: { name?: string }; Body: Readable }>(
      '/api/v1/admin/backups/upload',
      { preHandler: requireAdmin, bodyLimit: Number.MAX_SAFE_INTEGER },
      async (request, reply) => {
        const name = String(request.query.name ?? '').slice(0, 200);
        const backup = await backups.receive(request.body, name);
        log(request, 'admin.backup_uploaded', backup.id);
        return reply.status(201).send({ backup });
      },
    );
  });
}
