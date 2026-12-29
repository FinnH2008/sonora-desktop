import { type EnvConfig, UpstreamError, ValidationError } from '@sonora/core';
import type { SonoraRepositories } from '@sonora/db';
import { z } from 'zod';
import type { AiModelLoader } from './ai-model-loader.js';
import { type ResolvedAiLlmConfig, resolveAiLlmConfig } from './ai-config.js';
import { validateAndResolveExternalUrl } from './url-guard.js';

export async function resolveEndpointUrl(
  llmConfig: ResolvedAiLlmConfig,
  config: EnvConfig,
): Promise<string> {
  const safeBaseUrl = await validateAndResolveExternalUrl(llmConfig.baseUrl, {
    allowHttp: true,
    allowPrivateNetwork: true,
    skipDnsLookup: config.NODE_ENV === 'test',
    label: 'Adresse der KI',
  });
  return `${safeBaseUrl}/chat/completions`;
}

export function extractJsonObject(rawContent: string): unknown {
  const trimmed = rawContent.trim();
  const strippedFence = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(strippedFence);
  } catch {
    const firstBrace = strippedFence.indexOf('{');
    const lastBrace = strippedFence.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const candidate = strippedFence.slice(firstBrace, lastBrace + 1);
      return JSON.parse(candidate);
    }
    throw new ValidationError('Response is not valid JSON');
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface StructuredFormat {
  name: string;
  schema: Record<string, unknown>;
}

export interface LlmQuestion {
  messages: ChatMessage[];
  format: StructuredFormat;
  temperature: number;
  /** Small models sometimes never stop writing; this ends them. */
  maxTokens: number;
}

/** Asks a language model, wherever it runs, and returns its raw text. */
export type AskLlm = (question: LlmQuestion) => Promise<string>;

/** Endpoints that only understand plain JSON mode, without schema or extras. */
const plainEndpoints = new Set<string>();
const MAX_REMEMBERED_ENDPOINTS = 32;

function rememberPlainEndpoint(endpointUrl: string): void {
  if (plainEndpoints.size >= MAX_REMEMBERED_ENDPOINTS) plainEndpoints.clear();
  plainEndpoints.add(endpointUrl);
}

export function toStructuredSchema(schema: z.ZodType): Record<string, unknown> {
  const jsonSchema = z.toJSONSchema(schema, {
    io: 'input',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  delete jsonSchema['$schema'];
  return jsonSchema;
}

function readChoiceContent(bodyJson: unknown): string | null {
  if (typeof bodyJson !== 'object' || bodyJson === null) {
    return null;
  }
  const choices = (bodyJson as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return null;
  }
  const first: unknown = choices[0];
  if (typeof first !== 'object' || first === null) {
    return null;
  }
  const message = (first as { message?: unknown }).message;
  if (typeof message !== 'object' || message === null) {
    return null;
  }
  const content = (message as { content?: unknown }).content;
  return typeof content === 'string' && content.length > 0 ? content : null;
}

/**
 * Sends one chat completion and returns the assistant's text. Asks for
 * structured output (`json_schema`, constrained decoding in Ollama ≥ 0.5),
 * which keeps tiny models on the schema; endpoints that reject it are retried
 * once in plain JSON mode and remembered.
 */
async function requestChatContent(
  question: LlmQuestion,
  options: {
    llmConfig: ResolvedAiLlmConfig;
    endpointUrl: string;
    loader: AiModelLoader;
  },
): Promise<string> {
  const { llmConfig, endpointUrl, loader } = options;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (llmConfig.apiKey) {
    headers['Authorization'] = `Bearer ${llmConfig.apiKey}`;
  }

  const send = async (isPlain: boolean): Promise<Response> => {
    try {
      return await fetch(endpointUrl, {
        method: 'POST',
        redirect: 'error',
        headers,
        body: JSON.stringify({
          model: llmConfig.model,
          temperature: question.temperature,
          max_tokens: question.maxTokens,
          ...(isPlain
            ? { response_format: { type: 'json_object' } }
            : {
                // Thinking first would take minutes without a GPU.
                reasoning_effort: 'none',
                response_format: {
                  type: 'json_schema',
                  json_schema: {
                    name: question.format.name,
                    schema: question.format.schema,
                  },
                },
              }),
          messages: question.messages,
        }),
        signal: AbortSignal.timeout(llmConfig.timeoutMs),
      });
    } catch (err) {
      const timedOut =
        err instanceof Error &&
        (err.name === 'TimeoutError' || err.name === 'AbortError');
      if (timedOut) {
        throw new UpstreamError(
          `Die KI hat nach ${String(Math.round(llmConfig.timeoutMs / 1000))} Sekunden nicht geantwortet (Modell „${llmConfig.model}“).`,
        );
      }
      const detail = err instanceof Error ? err.message : 'Connection failed';
      throw new UpstreamError(
        `Die KI ist unter ${llmConfig.baseUrl} nicht erreichbar (${detail}).`,
      );
    }
  };

  let response = await send(plainEndpoints.has(endpointUrl));
  if (
    (response.status === 400 || response.status === 422) &&
    !plainEndpoints.has(endpointUrl)
  ) {
    // Older servers do not understand json_schema; retry once in JSON mode.
    await response.body?.cancel();
    rememberPlainEndpoint(endpointUrl);
    response = await send(true);
  }

  if (response.status === 404) {
    await response.body?.cancel();
    const state = await loader.ensure(
      endpointUrl.replace(/\/chat\/completions$/, ''),
      llmConfig.model,
    );
    throw new UpstreamError(
      state === null
        ? `Das Modell „${llmConfig.model}“ gibt es auf deinem KI-Server nicht. Lade es dort oder trag in den Einstellungen ein anderes ein.`
        : `Das Modell „${llmConfig.model}“ fehlte noch und lädt jetzt. Je nach Leitung dauert das ein paar Minuten.`,
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new UpstreamError(
      `Der KI-Server hat mit einem Fehler geantwortet (HTTP ${String(response.status)}).`,
    );
  }

  let bodyJson: unknown;
  try {
    bodyJson = await response.json();
  } catch {
    throw new UpstreamError('Der KI-Server hat etwas Unlesbares geschickt.');
  }

  const content = readChoiceContent(bodyJson);
  if (!content) {
    throw new UpstreamError('Der KI-Server hat eine leere Antwort geschickt.');
  }
  return content;
}

/** Fragt die KI, die in der Verwaltung eingetragen ist. */
export function createServerAsk(options: {
  config: EnvConfig;
  repos: SonoraRepositories;
  loader: AiModelLoader;
}): AskLlm {
  return async (question) => {
    const llmConfig = resolveAiLlmConfig(options.config, options.repos);
    if (!llmConfig.enabled) {
      throw new ValidationError(
        'KI-Playlists sind ausgeschaltet. Ein Administrator kann sie in der Verwaltung unter „KI“ einschalten.',
      );
    }
    return requestChatContent(question, {
      llmConfig,
      endpointUrl: await resolveEndpointUrl(llmConfig, options.config),
      loader: options.loader,
    });
  };
}
