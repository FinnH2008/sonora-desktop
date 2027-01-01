/** Was der Server gerade tut, für die Titelleiste. */
export interface ServerJob {
  label: string;
  /** Anteil von 0 bis 1; `null`, solange niemand weiß, wie viel es ist. */
  share: number | null;
}

const LABELS: Readonly<Record<string, string>> = {
  new: 'Liest Angaben',
  covers: 'Sucht Cover',
  tags: 'Liest neu',
  albums: 'Prüft Alben',
  portraits: 'Sucht Bilder',
  analysis: 'Analysiert Musik',
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** Liest die Antwort von `/api/v1/library/ingest-status`. */
export function readServerJob(body: unknown): ServerJob | null {
  if (!isObject(body)) return null;
  if (body.scanRunning === true) {
    return { label: 'Liest Musik ein', share: null };
  }
  const { progress } = body;
  if (!isObject(progress) || typeof progress.kind !== 'string') return null;
  const { done, total } = progress;
  return {
    label: LABELS[progress.kind] ?? 'Arbeitet',
    share:
      typeof done === 'number' && typeof total === 'number' && total > 0
        ? done / total
        : null,
  };
}
