import { rpc as rpcRaw } from '../shared/rpc.js';
import { createStore } from './state.js';
import { SearchBox } from './search-box.js';
import type { RpcClient } from './state.js';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const rpc: RpcClient = (method, ...args) => (rpcRaw as (...a: unknown[]) => Promise<unknown>)(method, ...args) as ReturnType<RpcClient>;

function boot(): void {
  const bannerEl = document.getElementById('banner')!;
  const searchEl = document.getElementById('search')!;
  const resultsEl = document.getElementById('results')!;
  const errorEl = document.getElementById('error')!;

  const store = createStore(rpc);
  new SearchBox(store, searchEl);

  function render(): void {
    const s = store.state();

    // Banner
    if (s.banner === 'migrate') {
      bannerEl.innerHTML =
        'Legacy data detected — <strong>Rebuild index?</strong> ' +
        '<button id="btn-rebuild">Rebuild</button> ' +
        '<button id="btn-dismiss">Dismiss</button>';
      document.getElementById('btn-rebuild')?.addEventListener('click', () => {
        void rpc('migrate-rebuild');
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

    // Results / loading / hint
    if (s.query.trim() === '') {
      resultsEl.innerHTML =
        '<p class="hint">Type to search — @tabs, site:, in:, before:, after:</p>';
    } else if (s.loading) {
      resultsEl.innerHTML = '<div class="spinner" aria-label="Loading…"></div>';
    } else {
      resultsEl.innerHTML =
        '<ul>' +
        s.results.map((r) => `<li>${escapeHtml(r.title)}</li>`).join('') +
        '</ul>';
    }
  }

  store.subscribe(render);
  render();
}

boot();

