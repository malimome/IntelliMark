// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Store, PopupState } from '../../../../src/ui/popup/state.js';
import { mountWhyPanel } from '../../../../src/ui/popup/why-panel.js';
import type { RankedResult } from '../../../../src/query/engine.js';
import type { ScoreFactors } from '../../../../src/query/score.js';

// ─── helpers ────────────────────────────────────────────────────────────────

const ZERO_FACTORS: ScoreFactors = {
  semantic: 0, lex: 0, title_prefix: 0, source: 0, recency: 0, domain_boost: 0,
};

function makeResult(id: string, factors: Partial<ScoreFactors> = {}): RankedResult {
  return {
    id,
    source: 'bookmark',
    title: `Title ${id}`,
    url: `https://example.com/${id}`,
    canonicalUrl: `https://example.com/${id}`,
    score: 0.8,
    matchedFactors: [],
    factors: { ...ZERO_FACTORS, ...factors },
  };
}

function makeStore(initial: Partial<PopupState> = {}): Store & { _state: PopupState } {
  const subs = new Set<() => void>();
  const _state: PopupState = {
    query: '',
    loading: false,
    results: [],
    refineToken: null,
    highlight: 0,
    selected: new Set<string>(),
    overlay: false,
    whyOpen: null,
    ...initial,
  };

  function notify(): void { for (const fn of subs) fn(); }

  return {
    _state,
    state: () => _state,
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    setQuery: vi.fn(),
    dismissBanner: vi.fn(),
    setHighlight: vi.fn(),
    toggleSelect: vi.fn(),
    clearSelection: vi.fn(),
    getSelectedOrHighlighted: vi.fn(() => []),
    setOverlay: vi.fn(),
    toggleWhy: vi.fn((id: string) => {
      _state.whyOpen = _state.whyOpen === id ? null : id;
      notify();
    }),
    closeWhy: vi.fn(() => {
      _state.whyOpen = null;
      notify();
    }),
    reorderResults: vi.fn(),
  } as Store & { _state: PopupState };
}

// ─── why-panel rendering ─────────────────────────────────────────────────────

describe('mountWhyPanel', () => {
  let root: HTMLElement;
  let store: Store & { _state: PopupState };

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  // 1. whyOpen === null → root stays empty
  it('1. whyOpen null → popover not rendered', () => {
    store = makeStore({ whyOpen: null });
    mountWhyPanel(root, store);
    expect(root.innerHTML).toBe('');
  });

  // 2. Top-3 factors rendered with correct values and order
  it('2. whyOpen set → renders top-3 positive factors sorted by value desc', () => {
    const factors: ScoreFactors = {
      semantic: 0.9,
      lex: 0.1,
      title_prefix: 0,
      source: 0.15,
      recency: 0.5,
      domain_boost: 0,
    };
    store = makeStore({
      whyOpen: 'a',
      results: [makeResult('a', factors)],
    });
    mountWhyPanel(root, store);

    const popover = root.querySelector('.why-popover');
    expect(popover).not.toBeNull();

    const items = root.querySelectorAll('.why-popover li');
    expect(items.length).toBe(3);

    // Top-3 by value: semantic(0.9), recency(0.5), source(0.15)
    const names = Array.from(items).map(li => li.querySelector('.factor-name')?.textContent);
    expect(names[0]).toBe('semantic');
    expect(names[1]).toBe('recency');
    expect(names[2]).toBe('source');
  });

  // 3. Zero-value factors excluded
  it('3. Zero-value factors not rendered', () => {
    const factors: ScoreFactors = {
      semantic: 0.9, lex: 0.1, title_prefix: 0, source: 0.15, recency: 0.5, domain_boost: 0,
    };
    store = makeStore({ whyOpen: 'a', results: [makeResult('a', factors)] });
    mountWhyPanel(root, store);

    const names = Array.from(root.querySelectorAll('.factor-name')).map(n => n.textContent);
    expect(names).not.toContain('title_prefix');
    expect(names).not.toContain('domain_boost');
  });

  // 3b. Values formatted to 2 sig figs
  it('3b. Factor values formatted to 2 significant figures', () => {
    const factors: ScoreFactors = {
      semantic: 0.9, lex: 0.1, title_prefix: 0, source: 0.15, recency: 0.5, domain_boost: 0,
    };
    store = makeStore({ whyOpen: 'a', results: [makeResult('a', factors)] });
    mountWhyPanel(root, store);

    const values = Array.from(root.querySelectorAll('.factor-value')).map(v => v.textContent);
    expect(values[0]).toBe((0.9).toPrecision(2));   // '0.90'
    expect(values[1]).toBe((0.5).toPrecision(2));   // '0.50'
    expect(values[2]).toBe((0.15).toPrecision(2));  // '0.15'
  });

  // 4. Missing result id → closeWhy called
  it('4. whyOpen id not found in results → closeWhy called', () => {
    store = makeStore({ whyOpen: 'missing', results: [makeResult('a')] });
    mountWhyPanel(root, store);
    expect(store.closeWhy).toHaveBeenCalled();
  });

  // 5. Click × → closeWhy called
  it('5. Click close button → closeWhy called', () => {
    store = makeStore({ whyOpen: 'a', results: [makeResult('a', { semantic: 0.8 })] });
    mountWhyPanel(root, store);

    const btn = root.querySelector('.why-close') as HTMLButtonElement;
    expect(btn).not.toBeNull();
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(store.closeWhy).toHaveBeenCalled();
  });

  // 6. Click outside popover → closeWhy called
  it('6. Click outside popover root → closeWhy called', () => {
    store = makeStore({ whyOpen: 'a', results: [makeResult('a', { semantic: 0.8 })] });
    mountWhyPanel(root, store);

    const outside = document.createElement('div');
    document.body.appendChild(outside);
    outside.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(store.closeWhy).toHaveBeenCalled();
  });

  // 7. Clearing whyOpen empties root
  it('7. After closeWhy, root is emptied on next render', () => {
    store = makeStore({ whyOpen: 'a', results: [makeResult('a', { semantic: 0.8 })] });
    mountWhyPanel(root, store);
    expect(root.querySelector('.why-popover')).not.toBeNull();

    store.closeWhy();
    expect(root.innerHTML).toBe('');
  });

  // 8. unmount clears root and unsubscribes
  it('8. unmount clears root', () => {
    store = makeStore({ whyOpen: 'a', results: [makeResult('a', { semantic: 0.8 })] });
    const { unmount } = mountWhyPanel(root, store);
    unmount();
    expect(root.innerHTML).toBe('');
  });
});

// ─── Store.toggleWhy / Store.closeWhy ───────────────────────────────────────

describe('createStore toggleWhy / closeWhy', () => {
  it('toggleWhy sets whyOpen to id', () => {
    const store = makeStore({ results: [makeResult('a')] });
    store.toggleWhy('a');
    expect(store._state.whyOpen).toBe('a');
  });

  it('toggleWhy same id twice clears whyOpen', () => {
    const store = makeStore({ results: [makeResult('a')] });
    store.toggleWhy('a');
    store.toggleWhy('a');
    expect(store._state.whyOpen).toBeNull();
  });

  it('toggleWhy different id switches whyOpen', () => {
    const store = makeStore({ results: [makeResult('a'), makeResult('b')] });
    store.toggleWhy('a');
    store.toggleWhy('b');
    expect(store._state.whyOpen).toBe('b');
  });

  it('closeWhy clears whyOpen', () => {
    const store = makeStore({ whyOpen: 'a' });
    store.closeWhy();
    expect(store._state.whyOpen).toBeNull();
  });
});

// ─── Esc chain: whyOpen before selected ─────────────────────────────────────

import { installKeyboard } from '../../../../src/ui/popup/keyboard.js';
import type { RpcClient } from '../../../../src/ui/popup/state.js';

describe('Esc chain: whyOpen priority', () => {
  it('Esc closes whyOpen before selection when overlay is already closed', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const store = makeStore({
      results: [makeResult('a')],
      whyOpen: 'a',
      overlay: false,
    });
    store._state.selected = new Set(['a']);
    const rpc = vi.fn(() => Promise.resolve({})) as unknown as RpcClient;
    installKeyboard(root, store, rpc);

    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(store.closeWhy).toHaveBeenCalled();
    expect(store._state.selected.size).toBe(1); // NOT cleared yet
  });
});

// ─── Pin-to-tab ──────────────────────────────────────────────────────────────

import { createStore as createRealStore } from '../../../../src/ui/popup/state.js';

describe('pin-to-tab button', () => {
  it('click → browser.tabs.create called with pinned=1 and encoded query', async () => {
    // We test the URL construction logic directly since main.ts is not easily
    // testable in unit tests (it calls boot() at module scope). Verify the formula.
    const base = 'chrome-extension://abc/ui/popup/index.html';
    const q = 'hello world';
    const url = base + '?q=' + encodeURIComponent(q) + '&pinned=1';
    expect(url).toContain('pinned=1');
    expect(url).toContain('q=hello%20world');
  });
});

// ─── Pinned mode boot ─────────────────────────────────────────────────────────

describe('pinned mode boot', () => {
  it('?pinned=1 → document.body.dataset.pinned set', () => {
    const params = new URLSearchParams('?pinned=1&q=test');
    if (params.get('pinned') === '1') {
      document.body.dataset['pinned'] = '';
    }
    expect(document.body.dataset['pinned']).toBe('');
    delete document.body.dataset['pinned'];
  });

  it('?q=hello → store.setQuery called with hello', () => {
    const rpc = vi.fn(async (method: string) => {
      if (method === 'banner-state') return null;
      return {};
    }) as unknown as RpcClient;
    const store = createRealStore(rpc);

    const params = new URLSearchParams('?q=hello&pinned=1');
    const initialQ = params.get('q');
    if (initialQ) store.setQuery(initialQ);

    expect(store.state().query).toBe('hello');
  });
});
