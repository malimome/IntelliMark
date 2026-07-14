import { rpc as rpcRaw } from '../shared/rpc.js';
import { createStore } from './state.js';
import { SearchBox } from './search-box.js';
import { mountResultList } from './result-list.js';
import { installKeyboard } from './keyboard.js';
import { installFilterChips } from './filter-chips.js';
import type { RpcClient } from './state.js';

const rpc: RpcClient = (method, ...args) => (rpcRaw as (...a: unknown[]) => Promise<unknown>)(method, ...args) as ReturnType<RpcClient>;

function boot(): void {
  const bannerEl = document.getElementById('banner')!;
  const chipsEl = document.getElementById('chips')!;
  const searchEl = document.getElementById('search')!;
  const acEl = document.getElementById('autocomplete') as HTMLElement;
  const resultsEl = document.getElementById('results')!;
  const errorEl = document.getElementById('error')!;
  const overlayEl = document.getElementById('overlay')!;

  const store = createStore(rpc);
  const searchBox = new SearchBox(store, searchEl);
  mountResultList(resultsEl, store);
  installKeyboard(document.body, store, rpc);
  installFilterChips({
    chipsRoot: chipsEl,
    autocompleteRoot: acEl,
    input: searchBox.input,
    store,
    rpc,
  });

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

    // Overlay
    if (s.overlay) {
      overlayEl.removeAttribute('hidden');
    } else {
      overlayEl.hidden = true;
    }
  }

  store.subscribe(render);
  render();
}

boot();

