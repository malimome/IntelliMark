import { afterEach, describe, expect, it, vi } from 'vitest';
import { log } from '../../../src/shared/log.js';
import {
  type RemoteConfig,
  RemoteError,
  createRemoteClient,
} from '../../../src/models/remote.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const cfg: RemoteConfig = {
  provider: 'openai',
  baseUrl: 'https://api.example.com/v1',
  embedModel: 'text-embedding-test',
  chatModel: 'gpt-test',
  apiKey: 'sk-test-key',
};


function mockOk(body: unknown): ReturnType<typeof Promise.resolve> {
  return Promise.resolve({ ok: true, status: 200, statusText: 'OK', json: () => Promise.resolve(body) });
}

function mockErr(status: number): ReturnType<typeof Promise.resolve> {
  return Promise.resolve({ ok: false, status, statusText: String(status), json: () => Promise.resolve({}) });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// embed
// ---------------------------------------------------------------------------

describe('embed', () => {
  it('happy path: returns Float32Array per text; correct URL/headers/body', async () => {
    const respBody = { data: [{ embedding: [0.1, 0.2, 0.3] }] };
    const mockFetch = vi.fn().mockResolvedValue(mockOk(respBody));
    vi.stubGlobal('fetch', mockFetch);

    const result = await createRemoteClient(cfg).embed(['hello']);

    expect(result).toHaveLength(1);
    expect(result[0]).toBeInstanceOf(Float32Array);
    expect(result[0][0]).toBeCloseTo(0.1, 5);

    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${cfg.baseUrl}/embeddings`);
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    const parsed = JSON.parse(init.body as string);
    expect(parsed.input).toEqual(['hello']);
    expect(parsed.model).toBe(cfg.embedModel);
  });

  it('multiple texts: all sent in one request', async () => {
    const respBody = { data: [{ embedding: [0.1] }, { embedding: [0.2] }, { embedding: [0.3] }] };
    const mockFetch = vi.fn().mockResolvedValue(mockOk(respBody));
    vi.stubGlobal('fetch', mockFetch);

    const result = await createRemoteClient(cfg).embed(['a', 'b', 'c']);

    expect(result).toHaveLength(3);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse((mockFetch.mock.calls[0] as [string, RequestInit])[1].body as string);
    expect(body.input).toEqual(['a', 'b', 'c']);
  });

  it('timeout: rejects with AbortError after 8s', async () => {
    vi.useFakeTimers();

    // Mock that never resolves — the implementation races fetch against an abort promise,
    // so the timeout causes the race to reject without the mock needing to react to abort.
    vi.stubGlobal('fetch', vi.fn(() => new Promise<never>(() => {})));

    const promise = createRemoteClient(cfg).embed(['hello']);
    // Pre-attach a no-op catch so that when the promise rejects (during timer
    // advancement, before our assertion below), V8 never sees it as unhandled.
    void promise.catch(() => undefined);

    await vi.advanceTimersByTimeAsync(8_100);

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('429 retry: 3 fetch calls; backoff waits observed', async () => {
    vi.useFakeTimers();

    const mockFetch = vi.fn()
      .mockResolvedValueOnce(mockErr(429))
      .mockResolvedValueOnce(mockErr(429))
      .mockResolvedValueOnce(mockOk({ data: [{ embedding: [0.5] }] }));
    vi.stubGlobal('fetch', mockFetch);

    const promise = createRemoteClient(cfg).embed(['hello']);

    // flush first fetch (already-resolved promise microtasks)
    await vi.advanceTimersByTimeAsync(0);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // advance past first backoff (≤600ms with 20% jitter)
    await vi.advanceTimersByTimeAsync(700);
    expect(mockFetch).toHaveBeenCalledTimes(2);

    // advance past second backoff (≤1800ms with 20% jitter)
    await vi.advanceTimersByTimeAsync(2_000);
    expect(mockFetch).toHaveBeenCalledTimes(3);

    await expect(promise).resolves.toHaveLength(1);
  });

  it('5xx retry: retries on 500 and succeeds on third attempt', async () => {
    vi.useFakeTimers();

    const mockFetch = vi.fn()
      .mockResolvedValueOnce(mockErr(500))
      .mockResolvedValueOnce(mockErr(500))
      .mockResolvedValueOnce(mockOk({ data: [{ embedding: [1.0] }] }));
    vi.stubGlobal('fetch', mockFetch);

    const promise = createRemoteClient(cfg).embed(['hello']);

    await vi.advanceTimersByTimeAsync(0);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(700);
    expect(mockFetch).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(mockFetch).toHaveBeenCalledTimes(3);

    await expect(promise).resolves.toBeDefined();
  });

  it('4xx non-429: throws RemoteError immediately; fetch called once', async () => {
    const mockFetch = vi.fn().mockResolvedValue(mockErr(401));
    vi.stubGlobal('fetch', mockFetch);

    await expect(createRemoteClient(cfg).embed(['hello'])).rejects.toMatchObject({
      name: 'RemoteError',
      status: 401,
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('network error retry: retries on TypeError then succeeds', async () => {
    vi.useFakeTimers();

    const mockFetch = vi.fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(mockOk({ data: [{ embedding: [0.1] }] }));
    vi.stubGlobal('fetch', mockFetch);

    const promise = createRemoteClient(cfg).embed(['hello']);

    await vi.advanceTimersByTimeAsync(0);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(700);
    expect(mockFetch).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(mockFetch).toHaveBeenCalledTimes(3);

    await expect(promise).resolves.toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// rerank
// ---------------------------------------------------------------------------

describe('rerank', () => {
  it('happy path: returns ordered ids from JSON response', async () => {
    const ids = ['c', 'a', 'b'];
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      mockOk({ choices: [{ message: { content: JSON.stringify(ids) } }] }),
    ));

    const candidates = [
      { id: 'a', text: 'foo' },
      { id: 'b', text: 'bar' },
      { id: 'c', text: 'baz' },
    ];
    const result = await createRemoteClient(cfg).rerank('query', candidates);
    expect(result).toEqual(['c', 'a', 'b']);
  });

  it('parse fallback: prose response returns input order', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      mockOk({ choices: [{ message: { content: 'Here are the results in order...' } }] }),
    ));

    const candidates = [{ id: 'a', text: 'foo' }, { id: 'b', text: 'bar' }];
    const result = await createRemoteClient(cfg).rerank('query', candidates);
    expect(result).toEqual(['a', 'b']);
  });

  it('truncates candidate text to 500 chars before sending', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      mockOk({ choices: [{ message: { content: '["a"]' } }] }),
    );
    vi.stubGlobal('fetch', mockFetch);

    const longText = 'x'.repeat(1_000);
    await createRemoteClient(cfg).rerank('q', [{ id: 'a', text: longText }]);

    const reqBody = JSON.parse((mockFetch.mock.calls[0] as [string, RequestInit])[1].body as string);
    const userContent = JSON.parse(reqBody.messages[1].content as string) as { candidates: Array<{ text: string }> };
    expect(userContent.candidates[0].text.length).toBe(500);
  });
});

// ---------------------------------------------------------------------------
// tag
// ---------------------------------------------------------------------------

describe('tag', () => {
  it('happy path: returns valid kebab-case tags', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      mockOk({ choices: [{ message: { content: JSON.stringify({ tags: ['javascript', 'web-dev', 'react', 'performance'] }) } }] }),
    ));

    const tags = await createRemoteClient(cfg).tag('React Perf', 'https://example.com', 'content');
    expect(tags).toEqual(['javascript', 'web-dev', 'react', 'performance']);
    for (const t of tags) expect(t).toMatch(/^[a-z0-9-]+$/);
  });

  it('rejects malformed tags; returns [] when fewer than 3 valid tags remain', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      mockOk({ choices: [{ message: { content: JSON.stringify({ tags: ['Good Tag', 'UPPERCASE', 'valid-tag'] }) } }] }),
    ));

    const tags = await createRemoteClient(cfg).tag('t', 'u', null);
    // 'Good Tag' and 'UPPERCASE' are filtered out → 1 valid tag < 3 → []
    expect(tags).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// testConnection
// ---------------------------------------------------------------------------

describe('testConnection', () => {
  it('returns {ok:true, latencyMs>=0} on 200', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      mockOk({ data: [{ embedding: [0.1] }] }),
    ));

    const result = await createRemoteClient(cfg).testConnection();
    expect(result.ok).toBe(true);
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.error).toBeUndefined();
  });

  it('returns {ok:false, error} on 500', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockErr(500)));

    const result = await createRemoteClient(cfg).testConnection();
    expect(result.ok).toBe(false);
    expect(typeof result.latencyMs).toBe('number');
    expect(result.error).toContain('500');
  });
});

// ---------------------------------------------------------------------------
// Auth header scheme
// ---------------------------------------------------------------------------

describe('auth headers', () => {
  it('bearer: produces Authorization: Bearer <key>', async () => {
    const mockFetch = vi.fn().mockResolvedValue(mockOk({ data: [{ embedding: [0.1] }] }));
    vi.stubGlobal('fetch', mockFetch);

    await createRemoteClient({ ...cfg, provider: 'openai' }).embed(['hello']);

    const headers = (mockFetch.mock.calls[0] as [string, RequestInit])[1]
      .headers as Record<string, string>;
    expect(headers['Authorization']).toBe(`Bearer ${cfg.apiKey}`);
  });

  it('api-key: produces api-key header (Azure style)', async () => {
    const mockFetch = vi.fn().mockResolvedValue(mockOk({ data: [{ embedding: [0.1] }] }));
    vi.stubGlobal('fetch', mockFetch);

    await createRemoteClient({ ...cfg, provider: 'azure' }).embed(['hello']);

    const headers = (mockFetch.mock.calls[0] as [string, RequestInit])[1]
      .headers as Record<string, string>;
    expect(headers['api-key']).toBe(cfg.apiKey);
    expect(headers['Authorization']).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// No key leakage
// ---------------------------------------------------------------------------

describe('no key leakage', () => {
  it('api key never appears in any log call after repeated failures', async () => {
    vi.useFakeTimers();

    const fakeKey = 'sk-fake-key';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockErr(429)));

    const logError = vi.spyOn(log, 'error');
    const logWarn = vi.spyOn(log, 'warn');
    const logInfo = vi.spyOn(log, 'info');

    const client = createRemoteClient({ ...cfg, apiKey: fakeKey });
    const promise = client.embed(['hello']).catch(() => undefined);

    await vi.advanceTimersByTimeAsync(10_000);
    await promise;

    const allArgs = [
      ...logError.mock.calls.flat(),
      ...logWarn.mock.calls.flat(),
      ...logInfo.mock.calls.flat(),
    ];
    for (const arg of allArgs) {
      const s = typeof arg === 'string' ? arg : JSON.stringify(arg);
      expect(s).not.toContain(fakeKey);
    }
  });
});

// ---------------------------------------------------------------------------
// Caller abort
// ---------------------------------------------------------------------------

describe('caller abort', () => {
  it('pre-aborted signal rejects immediately; fetch not called', async () => {
    const mockFetch = vi.fn();
    vi.stubGlobal('fetch', mockFetch);

    const ctrl = new AbortController();
    ctrl.abort();

    await expect(createRemoteClient(cfg).embed(['hello'], ctrl.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// RemoteError export
// ---------------------------------------------------------------------------

describe('RemoteError', () => {
  it('exposes status and name', () => {
    const e = new RemoteError(403, 'Forbidden');
    expect(e.name).toBe('RemoteError');
    expect(e.status).toBe(403);
    expect(e.message).toContain('403');
  });
});
