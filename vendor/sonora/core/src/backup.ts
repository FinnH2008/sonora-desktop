import { z } from 'zod';

/**
 * Why a backup exists. `restore` is the state right before an older one was
 * brought back, `upload` came from outside.
 */
export const BackupReasonSchema = z.enum([
  'nightly',
  'manual',
  'update',
  'restore',
  'upload',
]);
export type BackupReason = z.infer<typeof BackupReasonSchema>;

export const BackupSchema = z.object({
  /** File name inside the backup folder. */
  id: z.string(),
  createdAt: z.string(),
  reason: BackupReasonSchema,
  /** Sonora version that wrote the data, if known. */
  version: z.string().nullable(),
  sizeBytes: z.number().int().nonnegative(),
});
export type Backup = z.infer<typeof BackupSchema>;

export const BackupJobSchema = z.object({
  kind: z.enum(['save', 'restore', 'upload']),
  progress: z.number().min(0).max(1),
});
export type BackupJob = z.infer<typeof BackupJobSchema>;

export const BackupsResponseSchema = z.object({
  /** Changes with every start, so a client notices the restart. */
  bootId: z.string(),
  directory: z.string(),
  freeBytes: z.number().nonnegative().nullable(),
  /** 0 = no nightly backups. */
  keepNights: z.number().int().nonnegative(),
  canRestore: z.boolean(),
  lastError: z.string().nullable(),
  job: BackupJobSchema.nullable(),
  backups: z.array(BackupSchema),
});
export type BackupsResponse = z.infer<typeof BackupsResponseSchema>;
