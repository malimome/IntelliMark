import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createStore } from '../../../../src/ui/popup/state.js';
import type { RpcClient } from '../../../../src/ui/popup/state.js';
import type { SearchResponse } from '../../../../src/query/engine.js';

// ─── helpers ──────────────────────────────────────────────────────────────────

/** Drain the microtask queue by chaining enough await ticks. */
async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

function makeResponse(titles: string[] = []): SearchResponse {
  return {
    results: titles.map((t, i) => ({
      id: `id-${i}`,
      source: 'bookmark' as const,
      title: t,
      url: `https://example.com/${i}`,
      canonicalUrl: `https://example.com/${i}`,
      score: 1,
      matchedFactors: [],
      factors: { semantic: 0, lex: 0, title_prefix: 0, source: 0, recency: 0, domain_boost: 0 },
    })),
    trace: {
      rewrite: { normalized: '' },
      filters: { text: '' },
      candidateCount: 0,
      scored: 0,
      kept: 0,
      ms: 0,
    },
  };
}

function makeAbortError(): Error {
  return Object.assign(new Error('aborted'), { name: 'AbortError' });
}

// ─── tests ────────────────────────────────────────────────────────────────────

describe('createStore', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('debounces: only last setQuery fires RPC after debounce', async () => {
    let searchCallCount = 0;
    let capturedQuery = '';

    const rpc = vi.fn(async (method: string, ...args: unknown[]) => {
      if (method === 'banner-state') return undefined;
      if (method === 'search') {
        searchCallCount++;
        capturedQuery = args[0] as string;
        return makeResponse([capturedQuery]);
      }
    }) as unknown as RpcClient;

    const store = createStore(rpc, { debounceMs: 80 });

    store.setQuery('a');
    store.setQuery('ab');
    store.setQuery('abc');

    expect(store.state().query).toBe('abc');
    expect(store.state().loading).toBe(false); // debounce not yet fired

    await vi.advanceTimersByTimeAsync(80);
    await flushMicrotasks();

    expect(searchCallCount).toBe(1);
    expect(capturedQuery).toBe('abc');
  });

  it('aborts prior controllers when a new query debounce fires', async () => {
    const abortSpy = vi.spyOn(AbortController.prototype, 'abort');

    const rpc = vi.fn(async (method: string) => {
      if (method === 'banner-state') return undefined;
      if (method === 'search') return makeResponse();
    }) as unknown as RpcClient;

    const store = createStore(rpc, { debounceMs: 80 });

    store.setQuery('a');
    await vi.advanceTimersByTimeAsync(80);
    await flushMicrotasks();

    store.setQuery('ab');
    await vi.advanceTimersByTimeAsync(80);
    await flushMicrotasks();

    // First controller should have been aborted when 'ab' debounce fired.
    expect(abortSpy).toHaveBeenCalledTimes(1);

    abortSpy.mockRestore();
  });

  it('rapid setQuery → one RPC call with the last query', async () => {
    let searchCallCount = 0;
    let capturedQuery = '';

    const rpc = vi.fn(async (method: string, ...args: unknown[]) => {
      if (method === 'banner-state') return undefined;
      if (method === 'search') {
        searchCallCount++;
        capturedQuery = args[0] as string;
        return makeResponse(['result']);
      }
    }) as unknown as RpcClient;

    const store = createStore(rpc, { debounceMs: 80 });

    store.setQuery('a');
    store.setQuery('ab');
    store.setQuery('abc');

    await vi.advanceTimersByTimeAsync(80);
    await flushMicrotasks();

    expect(searchCallCount).toBe(1);
    expect(capturedQuery).toBe('abc');
  });

  it('error path: RPC rejects → state.error populated, loading false, results cleared', async () => {
    const rpc = vi.fn(async (method: string) => {
      if (method === 'banner-state') return undefined;
      if (method === 'search') throw new Error('network failure');
    }) as unknown as RpcClient;

    const store = createStore(rpc, { debounceMs: 80 });

    store.setQuery('hello');
    await vi.advanceTimersByTimeAsync(80);
    await flushMicrotasks();

    expect(store.state().error).toBe('network failure');
    expect(store.state().loading).toBe(false);
    expect(store.state().results).toHaveLength(0);
  });

  it('AbortError: ignored — no error set, state not corrupted', async () => {
    let rejectFn: ((e: Error) => void) | undefined;

    const rpc = vi.fn(async (method: string) => {
      if (method === 'banner-state') return undefined;
      if (method === 'search') {
        return new Promise<SearchResponse>((_res, rej) => {
          rejectFn = rej;
        });
      }
    }) as unknown as RpcClient;

    const store = createStore(rpc, { debounceMs: 80 });

    store.setQuery('hello');
    await vi.advanceTimersByTimeAsync(80);
    await flushMicrotasks();

    // RPC is now in flight, loading=true
    expect(store.state().loading).toBe(true);
    expect(rejectFn).toBeDefined();

    // Reject with AbortError
    rejectFn!(makeAbortError());
    await flushMicrotasks();

    // AbortError should be silently ignored — no error surfaced
    expect(store.state().error).toBeUndefined();
  });

  it('empty query cancels in-flight, clears results and loading', async () => {
    let resolveSearch: ((r: SearchResponse) => void) | undefined;

    const rpc = vi.fn(async (method: string) => {
      if (method === 'banner-state') return undefined;
      if (method === 'search') {
        return new Promise<SearchResponse>((res) => {
          resolveSearch = res;
        });
      }
    }) as unknown as RpcClient;

    const abortSpy = vi.spyOn(AbortController.prototype, 'abort');
    const store = createStore(rpc, { debounceMs: 80 });

    // Start a query
    store.setQuery('abc');
    await vi.advanceTimersByTimeAsync(80);
    await flushMicrotasks();

    expect(store.state().loading).toBe(true);

    // Empty query should abort and clear
    store.setQuery('');
    await flushMicrotasks();

    expect(store.state().loading).toBe(false);
    expect(store.state().results).toHaveLength(0);
    expect(abortSpy).toHaveBeenCalledTimes(1);

    // Resolve the original search — should NOT overwrite state (token check)
    resolveSearch!(makeResponse(['stale result']));
    await flushMicrotasks();

    expect(store.state().results).toHaveLength(0);

    abortSpy.mockRestore();
  });

  it('dismissBanner: clears banner, calls dismiss-banner RPC', async () => {
    const rpc = vi.fn(async (method: string) => {
      if (method === 'banner-state') return 'migrate' as const;
      if (method === 'dismiss-banner') return undefined;
    }) as unknown as RpcClient;

    const store = createStore(rpc, { debounceMs: 80 });

    // Flush banner-state microtask
    await flushMicrotasks();
    expect(store.state().banner).toBe('migrate');

    await store.dismissBanner();

    expect(store.state().banner).toBeUndefined();
    expect(rpc).toHaveBeenCalledWith('dismiss-banner');
  });

  it('banner-state on init: mock returns migrate → state.banner set after microtask flush', async () => {
    const rpc = vi.fn(async (method: string) => {
      if (method === 'banner-state') return 'migrate' as const;
    }) as unknown as RpcClient;

    const store = createStore(rpc, { debounceMs: 80 });

    expect(store.state().banner).toBeUndefined(); // not yet resolved

    await flushMicrotasks();

    expect(store.state().banner).toBe('migrate');
  });

  it('subscribe returns unsubscribe that stops notifications', () => {
    const rpc = vi.fn(async (method: string) => {
      if (method === 'banner-state') return undefined;
    }) as unknown as RpcClient;

    const store = createStore(rpc, { debounceMs: 80 });
    let count = 0;
    const unsub = store.subscribe(() => { count++; });

    store.setQuery('a');
    unsub();
    store.setQuery('b');

    expect(count).toBe(1); // only the first setQuery before unsub
  });
});
