import {
  type AiKeepAwake,
  AiKeepAwakeSchema,
  type AiThoroughness,
  AiThoroughnessSchema,
  DEFAULT_AI_LLM_MODEL,
  type EnvConfig,
  FORMER_DEFAULT_AI_LLM_MODEL,
} from '@sonora/core';
import type { SonoraRepositories } from '@sonora/db';

export interface ResolvedAiLlmConfig {
  enabled: boolean;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  apiKey: string;
  thoroughness: AiThoroughness;
  keepAwake: AiKeepAwake;
}

export function resolveAiLlmConfig(
  config: EnvConfig,
  repos: SonoraRepositories,
): ResolvedAiLlmConfig {
  const allSettings = new Map(
    repos.settings.listSettings().map((s) => [s.key, s.value]),
  );

  const rawEnabled = allSettings.get('ai.enabled');
  const enabled =
    typeof rawEnabled === 'boolean'
      ? rawEnabled
      : typeof rawEnabled === 'string'
        ? rawEnabled === 'true' || rawEnabled === '1'
        : config.AI_PLAYLISTS_ENABLED;

  const rawBaseUrl = allSettings.get('ai.base_url');
  const baseUrl =
    typeof rawBaseUrl === 'string' && rawBaseUrl.trim().length > 0
      ? rawBaseUrl.trim().replace(/\/+$/, '')
      : config.AI_LLM_BASE_URL.replace(/\/+$/, '');

  const rawModel = allSettings.get('ai.model');
  const model =
    typeof rawModel === 'string' && rawModel.trim().length > 0
      ? rawModel.trim()
      : config.AI_LLM_MODEL === FORMER_DEFAULT_AI_LLM_MODEL
        ? DEFAULT_AI_LLM_MODEL
        : config.AI_LLM_MODEL;

  const rawTimeout = allSettings.get('ai.timeout_ms');
  const timeoutMs =
    typeof rawTimeout === 'number' &&
    Number.isFinite(rawTimeout) &&
    rawTimeout >= 500 &&
    rawTimeout <= 120000
      ? Math.round(rawTimeout)
      : config.AI_LLM_TIMEOUT_MS;

  const thoroughness = AiThoroughnessSchema.safeParse(
    allSettings.get('ai.thoroughness'),
  );
  const keepAwake = AiKeepAwakeSchema.safeParse(
    allSettings.get('ai.keep_awake'),
  );

  const rawApiKey = allSettings.get('ai.api_key');
  const apiKey =
    typeof rawApiKey === 'string' && rawApiKey.trim().length > 0
      ? rawApiKey.trim()
      : '';

  return {
    enabled,
    baseUrl,
    model,
    timeoutMs,
    apiKey,
    thoroughness: thoroughness.data ?? 'auto',
    keepAwake: keepAwake.data ?? 'short',
  };
}
