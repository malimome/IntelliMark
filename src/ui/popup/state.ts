import type { RankedResult, QueryTrace } from '../../query/engine.js';
import { QUERY_DEBOUNCE_MS } from '../../shared/config.js';

export type PopupState = {
  query: string;
  loading: boolean;
  results: RankedResult[];
  refineToken: string | null;
  trace?: QueryTrace;
  error?: string;
  banner?: 'migrate';
  highlight: number;
  selected: Set<string>;
  overlay: boolean;
  whyOpen: string | null;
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
  setHighlight(i: number): void;
  toggleSelect(id: string): void;
  clearSelection(): void;
  getSelectedOrHighlighted(): string[];
  setOverlay(v: boolean): void;
  toggleWhy(id: string): void;
  closeWhy(): void;
  reorderResults(orderedIds: string[]): void;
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
    refineToken: null,
    highlight: 0,
    selected: new Set<string>(),
    overlay: false,
    whyOpen: null,
  };

  const subscribers = new Set<() => void>();

  function notify(): void {
    // Clamp highlight whenever state is notified.
    if (_state.results.length > 0) {
      _state.highlight = Math.min(_state.highlight, _state.results.length - 1);
    } else {
      _state.highlight = 0;
    }
    for (const fn of subscribers) fn();
  }

  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let latest = 0;
  let currentController: AbortController | undefined;

  function setQuery(q: string): void {
    _state.query = q;
    _state.refineToken = null; // discard stale token on every new query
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
        _state.refineToken = resp.refineToken ?? null;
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

  function setHighlight(i: number): void {
    const max = _state.results.length - 1;
    _state.highlight = _state.results.length === 0 ? 0 : Math.max(0, Math.min(i, max));
    notify();
  }

  function toggleSelect(id: string): void {
    if (_state.selected.has(id)) {
      _state.selected.delete(id);
    } else {
      _state.selected.add(id);
    }
    notify();
  }

  function clearSelection(): void {
    _state.selected.clear();
    notify();
  }

  function getSelectedOrHighlighted(): string[] {
    if (_state.selected.size > 0) return Array.from(_state.selected);
    const id = _state.results[_state.highlight]?.id;
    return id ? [id] : [];
  }

  function setOverlay(v: boolean): void {
    _state.overlay = v;
    notify();
  }

  function toggleWhy(id: string): void {
    _state.whyOpen = _state.whyOpen === id ? null : id;
    notify();
  }

  function closeWhy(): void {
    _state.whyOpen = null;
    notify();
  }

  function reorderResults(orderedIds: string[]): void {
    const current = _state.results;
    const remaining = new Map(current.map(r => [r.id, r]));
    const reordered: typeof current = [];
    for (const id of orderedIds) {
      const r = remaining.get(id);
      if (r) { reordered.push(r); remaining.delete(id); }
    }
    // Append any ids not in orderedIds, in their original order.
    for (const r of current) {
      if (remaining.has(r.id)) reordered.push(r);
    }
    _state.results = reordered;
    _state.highlight = 0;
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
    setHighlight,
    toggleSelect,
    clearSelection,
    getSelectedOrHighlighted,
    setOverlay,
    toggleWhy,
    closeWhy,
    reorderResults,
  };
}
