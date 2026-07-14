import type { RankedResult, QueryTrace } from '../../query/engine.js';
import { QUERY_DEBOUNCE_MS } from '../../shared/config.js';

export type PopupState = {
  query: string;
  loading: boolean;
  results: RankedResult[];
  trace?: QueryTrace;
  error?: string;
  banner?: 'migrate';
};

export type RpcClient = <M extends keyof import('../../shared/rpc-protocol.js').RpcMethodMap>(
  method: M,
  ...args: import('../../shared/rpc-protocol.js').RpcMethodMap[M]['args']
) => Promise<import('../../shared/rpc-protocol.js').RpcMethodMap[M]['result']>;

export type Store = {
  state: () => PopupState;
  subscribe(fn: () => void): () => void;
  setQuery(q: string): void;
  dismissBanner(): Promise<void>;
};

export function createStore(
  rpc: RpcClient,
  deps?: { now?: () => number; debounceMs?: number },
): Store {
  const debounceMs = deps?.debounceMs ?? QUERY_DEBOUNCE_MS;

  const _state: PopupState = {
    query: '',
    loading: false,
    results: [],
  };

  const subscribers = new Set<() => void>();

  function notify(): void {
    for (const fn of subscribers) fn();
  }

  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let latest = 0;
  let currentController: AbortController | undefined;

  function setQuery(q: string): void {
    _state.query = q;
    notify();

    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
      debounceTimer = undefined;
    }

    if (q.trim() === '') {
      if (currentController) {
        currentController.abort();
        currentController = undefined;
      }
      latest++; // invalidate any in-flight promise
      _state.results = [];
      delete _state.trace;
      delete _state.error;
      _state.loading = false;
      notify();
      return;
    }

    debounceTimer = setTimeout(async () => {
      debounceTimer = undefined;

      // Abort the previous in-flight request before starting a new one.
      if (currentController) {
        currentController.abort();
      }
      currentController = new AbortController();

      const token = ++latest;
      _state.loading = true;
      notify();

      try {
        const resp = await rpc('search', q);
        if (token !== latest) return; // superseded
        _state.results = resp.results;
        _state.trace = resp.trace;
        delete _state.error;
        _state.loading = false;
        notify();
      } catch (err: unknown) {
        if (token !== latest) return;
        const isAbort =
          err instanceof Error && err.name === 'AbortError';
        if (isAbort) {
          // Another request is in flight — leave loading state as-is.
          return;
        }
        _state.error = err instanceof Error ? err.message : String(err);
        _state.loading = false;
        _state.results = [];
        notify();
      }
    }, debounceMs);
  }

  async function dismissBanner(): Promise<void> {
    await rpc('dismiss-banner');
    delete _state.banner;
    notify();
  }

  // Fire-and-forget banner check on construction.
  void rpc('banner-state')
    .then((result) => {
      if (result) {
        _state.banner = result;
        notify();
      }
    })
    .catch(() => {
      /* ignore — banner is non-critical */
    });

  return {
    state: () => _state,
    subscribe(fn) {
      subscribers.add(fn);
      return () => { subscribers.delete(fn); };
    },
    setQuery,
    dismissBanner,
  };
}
