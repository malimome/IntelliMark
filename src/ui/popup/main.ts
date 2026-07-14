import { rpc as rpcRaw } from '../shared/rpc.js';
import { browser } from '../../platform/index.js';
import { createStore } from './state.js';
import { SearchBox } from './search-box.js';
import { mountResultList } from './result-list.js';
import { installKeyboard } from './keyboard.js';
import { installFilterChips } from './filter-chips.js';
import { mountWhyPanel } from './why-panel.js';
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
  const whyRootEl = document.getElementById('why-popover-root')!;
  const pinTabBtn = document.getElementById('pin-tab') as HTMLButtonElement | null;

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
  mountWhyPanel(whyRootEl, store);

  // Delegate .why button clicks from the results area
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

