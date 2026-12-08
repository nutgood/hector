import { type ProviderConfig, probeCompletion } from '@hector/agent-core';
import type { Logger } from '@hector/core';
import {
  type ChatProbeResult,
  type ProbeErrorCode,
  type ProbeResult,
  type ProviderKind,
  ProviderModel,
} from '@hector/protocol';
import type { Deps } from '../deps';
import { runnerFetch } from '../runners/runner-fetch';

export const DISCOVERY_TIMEOUT_MS = 10_000;
export const MAX_DISCOVERED_MODELS = 500;

export interface DiscoverTarget {
  kind: ProviderKind;
  baseUrl: string | null;
  apiKey: string | null;
}

export interface DiscoverOptions {
  timeoutMs?: number;
  logger?: Logger;
}

const BODY_LOG_LIMIT = 2000;

function errorName(err: unknown): string {
  if (typeof err !== 'object' || err === null || !('name' in err)) return '';
  return typeof err.name === 'string' ? err.name : '';
}

function aborted(err: unknown): boolean {
  const name = errorName(err);
  return name === 'TimeoutError' || name === 'AbortError';
}

function statusToCode(status: number | null): ProbeErrorCode {
  if (status === null) return 'unreachable';
  if (status === 401 || status === 403) return 'unauthorized';
  return 'bad_response';
}

function modelsRequest(target: DiscoverTarget): { url: string; headers: Record<string, string> } {
  const headers: Record<string, string> = {};
  switch (target.kind) {
    case 'openai':
      if (target.apiKey !== null) headers.authorization = `Bearer ${target.apiKey}`;
      return { url: 'https://api.openai.com/v1/models', headers };
    case 'anthropic':
      if (target.apiKey !== null) headers['x-api-key'] = target.apiKey;
      headers['anthropic-version'] = '2023-06-01';
      return { url: 'https://api.anthropic.com/v1/models?limit=1000', headers };
    case 'openai_compatible': {
      if (target.baseUrl === null) {
        throw new Error('openai_compatible discovery requires a base url');
      }
      if (target.apiKey !== null) headers.authorization = `Bearer ${target.apiKey}`;
      return { url: `${target.baseUrl.replace(/\/+$/, '')}/models`, headers };
    }
  }
}

function parseModelIds(text: string): string[] | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof json !== 'object' || json === null) return null;
  const data = (json as { data?: unknown }).data;
  if (!Array.isArray(data)) return null;
  const ids: string[] = [];
  for (const item of data) {
    if (typeof item !== 'object' || item === null) continue;
    const parsed = ProviderModel.safeParse((item as { id?: unknown }).id);
    if (parsed.success) ids.push(parsed.data);
  }
  return ids;
}

async function bodySnippet(response: Response): Promise<string | null> {
  const text = await response.text().catch(() => null);
  return text === null ? null : text.slice(0, BODY_LOG_LIMIT);
}

export async function listModels(
  target: DiscoverTarget,
  fetchImpl: typeof fetch,
  options: DiscoverOptions = {},
): Promise<ProbeResult> {
  const log = options.logger;
  const { url, headers } = modelsRequest(target);
  const started = performance.now();
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(options.timeoutMs ?? DISCOVERY_TIMEOUT_MS),
    });
  } catch (err) {
    const code: ProbeErrorCode = aborted(err) ? 'timeout' : 'unreachable';
    log?.warn({ err, code, kind: target.kind }, 'provider model discovery failed');
    return { ok: false, error: code };
  }
  if (response.status === 401 || response.status === 403) {
    log?.warn({ status: response.status, body: await bodySnippet(response) }, 'provider model discovery rejected');
    return { ok: false, error: 'unauthorized' };
  }
  if (!response.ok) {
    log?.warn({ status: response.status, body: await bodySnippet(response) }, 'provider model discovery rejected');
    return { ok: false, error: 'bad_response', status: response.status };
  }
  let text: string;
  try {
    text = await response.text();
  } catch (err) {
    const code: ProbeErrorCode = aborted(err) ? 'timeout' : 'unreachable';
    log?.warn({ err, code, kind: target.kind }, 'provider model discovery body read failed');
    return { ok: false, error: code };
  }
  const ids = parseModelIds(text);
  if (ids === null) {
    log?.warn(
      { status: response.status, body: text.slice(0, BODY_LOG_LIMIT) },
      'provider model discovery malformed body',
    );
    return { ok: false, error: 'bad_response', status: response.status };
  }
  const models = [...new Set(ids)].sort().slice(0, MAX_DISCOVERED_MODELS);
  return { ok: true, models, latencyMs: Math.round(performance.now() - started) };
}

export async function probeChat(
  deps: Deps,
  target: DiscoverTarget,
  runnerId: string | null,
  model: string,
  options: { timeoutMs?: number } = {},
): Promise<ChatProbeResult> {
  const config: ProviderConfig = {
    id: 'probe',
    kind: target.kind,
    baseUrl: target.baseUrl,
    apiKey: target.apiKey,
    ...(runnerId === null ? {} : { fetch: runnerFetch(deps, runnerId) }),
  };
  const result = await probeCompletion(config, model, {
    prompt: 'ping',
    maxOutputTokens: 1,
    timeoutMs: options.timeoutMs ?? DISCOVERY_TIMEOUT_MS,
  });
  if (result.ok) return { ok: true, latencyMs: result.latencyMs };
  const code = result.timedOut ? 'timeout' : statusToCode(result.status);
  deps.logger.warn({ status: result.status, code, timedOut: result.timedOut }, 'provider chat probe failed');
  return code === 'bad_response' && result.status !== null
    ? { ok: false, error: code, status: result.status }
    : { ok: false, error: code };
}
