// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SearchBox } from '../../../../src/ui/popup/search-box.js';
import type { Store, PopupState } from '../../../../src/ui/popup/state.js';

// ─── minimal Store stub ───────────────────────────────────────────────────────

function makeStore(initial?: Partial<PopupState>): Store & { _state: PopupState; _subs: Set<() => void> } {
  const _state: PopupState = {
    query: '',
    loading: false,
    results: [],
    highlight: 0,
    selected: new Set<string>(),
    overlay: false,
    ...initial,
  };
  const _subs = new Set<() => void>();

  return {
    _state,
    _subs,
    state: () => _state,
    subscribe(fn) {
      _subs.add(fn);
      return () => { _subs.delete(fn); };
    },
    setQuery: vi.fn((q: string) => {
      _state.query = q;
      for (const fn of _subs) fn();
    }),
    dismissBanner: vi.fn(async () => {}),
    setHighlight: vi.fn((i: number) => { _state.highlight = i; }),
    toggleSelect: vi.fn(),
    clearSelection: vi.fn(),
    getSelectedOrHighlighted: vi.fn(() => []),
    setOverlay: vi.fn(),
  };
}

// ─── tests ────────────────────────────────────────────────────────────────────

describe('SearchBox', () => {
  let container: HTMLElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  it('renders an input inside the container', () => {
    const store = makeStore();
    new SearchBox(store, container);
    const input = container.querySelector('input');
    expect(input).not.toBeNull();
  });

  it('typing calls store.setQuery with the input value', () => {
    const store = makeStore();
    new SearchBox(store, container);
    const input = container.querySelector('input') as HTMLInputElement;

    input.value = 'hello';
    input.dispatchEvent(new Event('input'));

    expect(store.setQuery).toHaveBeenCalledWith('hello');
  });

  it('Escape clears the input and calls setQuery("")', () => {
    const store = makeStore({ query: 'something' });
    new SearchBox(store, container);
    const input = container.querySelector('input') as HTMLInputElement;

    input.value = 'something';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(input.value).toBe('');
    expect(store.setQuery).toHaveBeenCalledWith('');
  });

  it('input value stays in sync when store.state().query changes externally', () => {
    const store = makeStore();
    new SearchBox(store, container);
    const input = container.querySelector('input') as HTMLInputElement;

    // External state change via setQuery (which notifies subscribers)
    store.setQuery('external');

    expect(input.value).toBe('external');
  });

  it('destroy() stops subscriber from being notified', () => {
    const store = makeStore();
    const sb = new SearchBox(store, container);
    const input = container.querySelector('input') as HTMLInputElement;

    sb.destroy();

    // External state change — input should NOT update since we destroyed
    store._state.query = 'after-destroy';
    for (const fn of store._subs) fn();

    expect(input.value).toBe(''); // still empty
  });
});
