import { rpc as rpcRaw } from '../shared/rpc.js';
import { browser } from '../../platform/index.js';
import { createStore } from './state.js';
import { SearchBox } from './search-box.js';
import { mountResultList } from './result-list.js';
import { installKeyboard } from './keyboard.js';
import { installFilterChips } from './filter-chips.js';
import { mountWhyPanel } from './why-panel.js';
import { mountRefinePill } from './refine-pill.js';
import { installDedupBanner } from './dedup-banner.js';
import { getFeatureFlag } from '../../shared/features.js';
import type { RpcClient } from './state.js';
import type { SearchResponse } from '../../query/engine.js';
import type { Cluster } from '../../query/tab-dedup.js';

// ─── RPC helpers for tab dedup ────────────────────────────────────────────────

export const detectTabDuplicates = (): Promise<Cluster[]> =>
  (rpcRaw as (...a: unknown[]) => Promise<Cluster[]>)('tab-dedup-detect');

export const closeTabDuplicates = (tabIds: number[]): Promise<{ closed: number }> =>
  (rpcRaw as (...a: unknown[]) => Promise<{ closed: number }>)('tab-dedup-close', tabIds);

const rpc: RpcClient = (method, ...args) => (rpcRaw as (...a: unknown[]) => Promise<unknown>)(method, ...args) as ReturnType<RpcClient>;

// ─── Refine-ready state (module-level for testability) ────────────────────────

let currentRefineToken: string | null = null;
let pendingRefine: { token: string; orderedIds: string[] } | null = null;
let cursorMovedSinceSearch = false;

export function _resetRefineStateForTest(): void {
  currentRefineToken = null;
  pendingRefine = null;
  cursorMovedSinceSearch = false;
}

export function getPopupRefineStateForTest(): {
  currentRefineToken: string | null;
  pendingRefine: { token: string; orderedIds: string[] } | null;
  cursorMovedSinceSearch: boolean;
} {
  return { currentRefineToken, pendingRefine, cursorMovedSinceSearch };
}

// ─── Boot ─────────────────────────────────────────────────────────────────────

function boot(): void {
  const bannerEl = document.getElementById('banner')!;
  const chipsEl = document.getElementById('chips')!;
  const searchEl = document.getElementById('search')!;
  const acEl = document.getElementById('autocomplete') as HTMLElement;
  const resultsEl = document.getElementById('results')!;
  const errorEl = document.getElementById('error')!;
  const overlayEl = document.getElementById('overlay')!;
  const whyRootEl = document.getElementById('why-popover-root')!;
  const pinTabBtn = document.getElementById('pin-tab') as HTMLButtonElement | null;

  // ─── Dedup banner ──────────────────────────────────────────────────────────
  void getFeatureFlag('TAB_DEDUP').then((enabled) => {
    if (!enabled) return;

    // Find or create the container element above the search input.
    let dedupContainer = document.getElementById('dedup-banner-container');
    if (!dedupContainer) {
      dedupContainer = document.createElement('div');
      dedupContainer.id = 'dedup-banner-container';
      const appEl = document.getElementById('app');
      if (appEl) {
        appEl.insertBefore(dedupContainer, searchEl);
      } else {
        resultsEl.parentNode?.insertBefore(dedupContainer, resultsEl);
      }
    }

    const banner = installDedupBanner({
      onDetect: detectTabDuplicates,
      onClose: closeTabDuplicates,
      container: dedupContainer,
    });

    // Initial load.
    void banner.refresh();

    // Refresh on focus (debounced 500 ms) so that opening/closing tabs elsewhere
    // updates the banner when the popup regains focus.
    let focusTimer: ReturnType<typeof setTimeout> | undefined;
    window.addEventListener('focus', () => {
      if (focusTimer !== undefined) clearTimeout(focusTimer);
      focusTimer = setTimeout(() => {
        focusTimer = undefined;
        void banner.refresh();
      }, 500);
    });
  });


  // Wrap rpc to capture refineToken from each search response.
  const wrappedRpc: RpcClient = async (method, ...args) => {
    const result = await rpc(method, ...args);
    if (method === 'search') {
      currentRefineToken = (result as SearchResponse).refineToken ?? null;
    }
    return result;
  };

  const store = createStore(wrappedRpc);
  const searchBox = new SearchBox(store, searchEl);
  mountResultList(resultsEl, store);
  installKeyboard(document.body, store, wrappedRpc);
  installFilterChips({
    chipsRoot: chipsEl,
    autocompleteRoot: acEl,
    input: searchBox.input,
    store,
    rpc: wrappedRpc,
  });
  mountWhyPanel(whyRootEl, store);

  // Mount refine pill right after the search input.
  const refinePill = mountRefinePill(searchEl, () => {
    if (pendingRefine && pendingRefine.token === currentRefineToken) {
      store.reorderResults(pendingRefine.orderedIds);
      pendingRefine = null;
    }
    refinePill.hide();
  });

  // On every new keystroke: clear all refine state so stale pending is discarded.
  searchBox.input.addEventListener('input', () => {
    cursorMovedSinceSearch = false;
    currentRefineToken = null;
    pendingRefine = null;
    refinePill.hide();
  });

  // Track cursor movement via arrow keys.
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      cursorMovedSinceSearch = true;
    }
  });

  // Track result clicks.
  resultsEl.addEventListener('click', () => {
    cursorMovedSinceSearch = true;
  });

  // Delegate .why button clicks from the results area.
  resultsEl.addEventListener('click', (e: MouseEvent) => {
    const target = e.target as Element | null;
    if (!target) return;
    const btn = target.closest<HTMLElement>('.why');
    if (btn) {
      e.stopPropagation();
      const id = btn.dataset['resultId'];
      if (id) store.toggleWhy(id);
    }
  });

  // Pin-to-tab
  if (pinTabBtn) {
    pinTabBtn.addEventListener('click', () => {
      const q = store.state().query;
      const url = browser.runtime.getURL('ui/popup/index.html') +
        '?q=' + encodeURIComponent(q) + '&pinned=1';
      void browser.tabs.create({ url });
    });
  }

  // Pinned-mode boot: read URL params
  const params = new URLSearchParams(location.search);
  if (params.get('pinned') === '1') {
    document.body.dataset['pinned'] = '';
  }
  const initialQ = params.get('q');
  if (initialQ) {
    store.setQuery(initialQ);
    searchBox.input.value = initialQ;
  }

  function render(): void {
    const s = store.state();

    // Banner
    if (s.banner === 'migrate') {
      bannerEl.innerHTML =
        'Legacy data detected — <strong>Rebuild index?</strong> ' +
        '<button id="btn-rebuild">Rebuild</button> ' +
        '<button id="btn-dismiss">Dismiss</button>';
      document.getElementById('btn-rebuild')?.addEventListener('click', () => {
        void wrappedRpc('migrate-rebuild');
      });
      document.getElementById('btn-dismiss')?.addEventListener('click', () => {
        void store.dismissBanner();
      });
    } else {
      bannerEl.innerHTML = '';
    }

    // Error
    if (s.error) {
      errorEl.textContent = s.error;
      errorEl.removeAttribute('hidden');
    } else {
      errorEl.hidden = true;
    }

    // Overlay
    if (s.overlay) {
      overlayEl.removeAttribute('hidden');
    } else {
      overlayEl.hidden = true;
    }
  }

  // Subscribe to refine-ready broadcasts from the engine.
  browser.runtime.onMessage.addListener((msg: unknown) => {
    if (
      typeof msg !== 'object' ||
      msg === null ||
      (msg as Record<string, unknown>)['type'] !== 'refine-ready'
    ) {
      return false;
    }
    const m = msg as { type: 'refine-ready'; refineToken: string; orderedIds: string[] };
    if (m.refineToken !== currentRefineToken) {
      return false; // stale or from a different popup context
    }
    if (!cursorMovedSinceSearch && document.activeElement === searchBox.input) {
      store.reorderResults(m.orderedIds);
      pendingRefine = null;
    } else {
      pendingRefine = { token: m.refineToken, orderedIds: m.orderedIds };
      refinePill.show();
    }
    return false;
  });

  store.subscribe(render);
  render();
}

boot();

