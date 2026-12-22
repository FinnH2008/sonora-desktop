/**
 * Single source of truth for the default project name.
 * Override at runtime via the APP_NAME environment variable in EnvConfigSchema.
 */
export const DEFAULT_APP_NAME = 'Sonora' as const;

/** Small local model for KI-Playlists (~1 GB, Apache-2.0) that runs on CPU-only home servers. */
export const DEFAULT_AI_LLM_MODEL = 'qwen2.5:1.5b' as const;
/** Per-request LLM timeout; CPU-only tiny models need headroom on the first (cold) request. */
export const DEFAULT_AI_LLM_TIMEOUT_MS = 60000 as const;

/**
 * Maximum number of tracks allowed when seeding or replacing a Jam/Party queue.
 */
export const MAX_JAM_QUEUE_ITEMS = 2000 as const;
