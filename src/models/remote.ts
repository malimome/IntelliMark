/**
 * OpenAI-compatible remote model client.
 *
 * Supports embed, rerank, tag, and testConnection over the OpenAI wire format.
 * Works with OpenAI, Azure OpenAI, Ollama, and any generic compatible endpoint.
 * API keys are never written to logs.
 * @module
 */

import type { RemoteProvider } from '../storage/settings-secret.js';
import { log } from '../shared/log.js';

export type { RemoteProvider };

export interface RemoteConfig {
  provider: RemoteProvider;
  baseUrl: string;
  embedModel: string; // e.g. 'text-embedding-3-small'
  chatModel: string; // e.g. 'gpt-4o-mini'
  apiKey: string;
}

export interface RemoteClient {
  embed(texts: string[], signal?: AbortSignal): Promise<Float32Array[]>;
  rerank(
    query: string,
    candidates: Array<{ id: string; text: string }>,
    signal?: AbortSignal,
  ): Promise<string[]>;
  tag(
    title: string,
    url: string,
    snippet: string | null,
    signal?: AbortSignal,
  ): Promise<string[]>;
  testConnection(signal?: AbortSignal): Promise<{ ok: boolean; latencyMs: number; error?: string }>;
}

export class RemoteError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(`HTTP ${status}: ${message}`);
    this.name = 'RemoteError';
  }
}

/** Provider preset defaults for baseUrl / models — exported for the Options UI. */
export const PROVIDER_PRESETS: Record<
  RemoteProvider,
  { baseUrl: string; embedModel: string; chatModel: string; authScheme: 'bearer' | 'api-key' }
> = {
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    embedModel: 'text-embedding-3-small',
    chatModel: 'gpt-4o-mini',
    authScheme: 'bearer',
  },
  azure: {
    baseUrl: '', // user configures
    embedModel: '',
    chatModel: '',
    authScheme: 'api-key',
  },
  ollama: {
    baseUrl: 'http://localhost:11434/v1',
    embedModel: 'nomic-embed-text',
    chatModel: 'llama3',
    authScheme: 'bearer', // ollama accepts anything
  },
  generic: {
    baseUrl: '',
    embedModel: '',
    chatModel: '',
    authScheme: 'bearer',
  },
};

const RERANK_SYSTEM_PROMPT =
  'You are a search re-ranker. The user sends a JSON object {query, candidates:[{id,text}]}. ' +
  'Return ONLY a JSON array of ids ordered from most to least relevant to the query. ' +
  'No prose, no explanation, no markdown.';

const TAG_SYSTEM_PROMPT =
  'You are a librarian assigning tags. The user sends {title, url, snippet}. ' +
  'Return ONLY JSON {"tags": ["tag1","tag2","tag3"]} with 3–5 tags. ' +
  'Tags MUST be lowercase, kebab-case (letters, digits, hyphens only, no spaces, no punctuation). ' +
  'Prefer concise, general-purpose tags (e.g. "javascript", "web-performance", "postgresql"). No explanation.';

const BACKOFFS = [500, 1500, 4000] as const;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isAbortError(err: unknown): boolean {
  return err != null && (err as { name?: string }).name === 'AbortError';
}

/** Polyfill for AbortSignal.any() — merges N signals into one without using AbortSignal.any. */
function mergeAbortSignals(...signals: (AbortSignal | undefined)[]): AbortSignal {
  const ctrl = new AbortController();
  for (const sig of signals) {
    if (!sig) continue;
    if (sig.aborted) {
      ctrl.abort(sig.reason);
      return ctrl.signal;
    }
    sig.addEventListener('abort', () => ctrl.abort(sig.reason), { once: true });
  }
  return ctrl.signal;
}

function createTimeoutSignal(ms: number): AbortSignal {
  const ctrl = new AbortController();
  const reason = new DOMException(`Timed out after ${ms}ms`, 'AbortError');
  setTimeout(
    // queueMicrotask defers the abort into the microtask queue so that all
    // promise reactions (from .catch, Promise.race, await) are visible to V8's
    // rejection tracker before the abort fires — prevents PromiseRejectionHandledWarning
    // in fake-timer environments where timer callbacks fire synchronously.
    () => queueMicrotask(() => ctrl.abort(reason)),
    ms,
  );
  return ctrl.signal;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      return;
    }
    const t = setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(t);
          reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
        },
        { once: true },
      );
    }
  });
}

function authHeaders(cfg: RemoteConfig): Record<string, string> {
  const { authScheme } = PROVIDER_PRESETS[cfg.provider];
  return authScheme === 'api-key'
    ? { 'api-key': cfg.apiKey }
    : { Authorization: `Bearer ${cfg.apiKey}` };
}

// ---------------------------------------------------------------------------
// Core HTTP with retry
// ---------------------------------------------------------------------------

async function postWithRetry(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  callerSignal: AbortSignal | undefined,
  timeoutMs: number,
  provider: string,
  operation: string,
): Promise<unknown> {
  let lastError: unknown;

  for (let attempt = 0; attempt < 3; attempt++) {
    if (callerSignal?.aborted) {
      throw callerSignal.reason ?? new DOMException('Aborted', 'AbortError');
    }

    const signal = mergeAbortSignals(callerSignal, createTimeoutSignal(timeoutMs));

    // Race the fetch against an explicit abort promise so the abort rejection
    // is always immediately handled by Promise.race (avoids transient
    // unhandledRejection in environments where abort fires synchronously).
    const abortPromise = new Promise<never>((_, reject) => {
      if (signal.aborted) {
        reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
        return;
      }
      signal.addEventListener(
        'abort',
        () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError')),
        { once: true },
      );
    });
    // Pre-attach a no-op catch so V8 never sees abortPromise as "unhandled" even
    // when the abort signal fires synchronously inside fake-timer callbacks.
    void abortPromise.catch(() => {});

    let rawResp: Response;
    try {
      rawResp = (await Promise.race([
        fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify(body),
          signal,
        }),
        abortPromise,
      ])) as Response;
    } catch (err) {
      if (isAbortError(err)) throw err;
      lastError = err;
      if (attempt < 2) {
        const jitter = 0.8 + Math.random() * 0.4;
        await sleep(Math.round(BACKOFFS[attempt] * jitter), callerSignal);
      }
      continue;
    }

    if (rawResp.ok) return await rawResp.json();

    if (rawResp.status === 429 || rawResp.status >= 500) {
      lastError = new RemoteError(rawResp.status, rawResp.statusText || String(rawResp.status));
      // fall through to retry
    } else {
      // non-retryable 4xx
      throw new RemoteError(rawResp.status, rawResp.statusText || String(rawResp.status));
    }

    if (attempt < 2) {
      const jitter = 0.8 + Math.random() * 0.4;
      await sleep(Math.round(BACKOFFS[attempt] * jitter), callerSignal);
    }
  }

  log.error('remote request failed after retries', { provider, operation });
  throw lastError;
}

// ---------------------------------------------------------------------------
// Public factory
// ---------------------------------------------------------------------------

export function createRemoteClient(cfg: RemoteConfig): RemoteClient {
  const hdrs = authHeaders(cfg);

  return {
    async embed(texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
      if (texts.length === 0) return [];
      const body = { model: cfg.embedModel, input: texts };
      const data = (await postWithRetry(
        `${cfg.baseUrl}/embeddings`,
        hdrs,
        body,
        signal,
        8_000,
        cfg.provider,
        'embed',
      )) as { data: Array<{ embedding: number[] }> };
      return data.data.map((d) => Float32Array.from(d.embedding));
    },

    async rerank(
      query: string,
      candidates: Array<{ id: string; text: string }>,
      signal?: AbortSignal,
    ): Promise<string[]> {
      if (candidates.length === 0) return [];
      const truncated = candidates.map((c) => ({ id: c.id, text: c.text.slice(0, 500) }));
      const body = {
        model: cfg.chatModel,
        temperature: 0,
        messages: [
          { role: 'system', content: RERANK_SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify({ query, candidates: truncated }) },
        ],
      };

      let rawData: unknown;
      try {
        rawData = await postWithRetry(
          `${cfg.baseUrl}/chat/completions`,
          hdrs,
          body,
          signal,
          20_000,
          cfg.provider,
          'rerank',
        );
      } catch (err) {
        if (isAbortError(err) || err instanceof RemoteError) throw err;
        return candidates.map((c) => c.id);
      }

      try {
        const data = rawData as { choices: Array<{ message: { content: string } }> };
        const content = data.choices[0]?.message?.content ?? '';
        const parsed: unknown = JSON.parse(content);
        if (Array.isArray(parsed)) return parsed as string[];
      } catch {
        // parse failure → fall through
      }
      return candidates.map((c) => c.id);
    },

    async tag(
      title: string,
      url: string,
      snippet: string | null,
      signal?: AbortSignal,
    ): Promise<string[]> {
      const body = {
        model: cfg.chatModel,
        temperature: 0.2,
        messages: [
          { role: 'system', content: TAG_SYSTEM_PROMPT },
          {
            role: 'user',
            content: JSON.stringify({
              title,
              url,
              snippet: snippet != null ? snippet.slice(0, 1000) : null,
            }),
          },
        ],
      };

      let rawData: unknown;
      try {
        rawData = await postWithRetry(
          `${cfg.baseUrl}/chat/completions`,
          hdrs,
          body,
          signal,
          12_000,
          cfg.provider,
          'tag',
        );
      } catch (err) {
        if (isAbortError(err)) throw err;
        return [];
      }

      try {
        const data = rawData as { choices: Array<{ message: { content: string } }> };
        const content = data.choices[0]?.message?.content ?? '';
        const parsed = JSON.parse(content) as { tags?: unknown };
        if (!Array.isArray(parsed.tags)) return [];
        const filtered = (parsed.tags as string[])
          .filter((t) => typeof t === 'string' && /^[a-z0-9-]+$/.test(t))
          .slice(0, 5);
        return filtered.length >= 3 ? filtered : [];
      } catch {
        return [];
      }
    },

    async testConnection(
      signal?: AbortSignal,
    ): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
      const start = performance.now();
      try {
        const merged = mergeAbortSignals(signal, createTimeoutSignal(8_000));
        const resp = await fetch(`${cfg.baseUrl}/embeddings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...hdrs },
          body: JSON.stringify({ model: cfg.embedModel, input: ['a'] }),
          signal: merged,
        });
        const latencyMs = performance.now() - start;
        if (resp.ok) return { ok: true, latencyMs };
        return { ok: false, latencyMs, error: `HTTP ${resp.status}` };
      } catch (err) {
        const latencyMs = performance.now() - start;
        const error = isAbortError(err)
          ? 'Aborted'
          : err instanceof Error
            ? err.message
            : String(err);
        return { ok: false, latencyMs, error };
      }
    },
  };
}
