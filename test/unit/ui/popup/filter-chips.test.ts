// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { installFilterChips, _resetCachesForTest } from '../../../../src/ui/popup/filter-chips.js';
import type { Store, PopupState, RpcClient } from '../../../../src/ui/popup/state.js';

// ─── helpers ─────────────────────────────────────────────────────────────────

function makeStore(initial: Partial<PopupState> = {}): Store & { _state: PopupState; _notify: () => void } {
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
  function _notify(): void { for (const fn of subs) fn(); }
  return {
    _state,
    _notify,
    state: () => _state,
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    setQuery: vi.fn((q: string) => { _state.query = q; _notify(); }),
    dismissBanner: vi.fn(async () => {}),
    setHighlight: vi.fn((i: number) => { _state.highlight = i; }),
    toggleSelect: vi.fn(),
    clearSelection: vi.fn(),
    getSelectedOrHighlighted: vi.fn(() => []),
    setOverlay: vi.fn(),
    toggleWhy: vi.fn(),
    closeWhy: vi.fn(),
    reorderResults: vi.fn(),
  };
}

function makeRpc(overrides: Partial<Record<string, (...a: unknown[]) => unknown>> = {}): RpcClient {
  return vi.fn(async (method: string, ...args: unknown[]) => {
    if (method in overrides) return overrides[method]!(...args);
    if (method === 'top-domains') return ['example.com', 'foo.com', 'bar.org', 'baz.net'];
    if (method === 'top-folders') return ['Projects', 'Work', 'Personal'];
    return null;
  }) as unknown as RpcClient;
}

function makeDom(): {
  chipsRoot: HTMLElement;
  autocompleteRoot: HTMLElement;
  input: HTMLInputElement;
} {
  const chipsRoot = document.createElement('div');
  const autocompleteRoot = document.createElement('div');
  (autocompleteRoot as HTMLElement & { hidden: boolean }).hidden = true;
  const input = document.createElement('input');
  input.type = 'search';
  document.body.appendChild(chipsRoot);
  document.body.appendChild(input);
  document.body.appendChild(autocompleteRoot);
  return { chipsRoot, autocompleteRoot, input };
}

function fireInput(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.selectionStart = value.length;
  input.selectionEnd = value.length;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function key(k: string): KeyboardEvent {
  return new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
}

// Wait for all queued microtasks (async RPC calls).
async function flush(): Promise<void> {
  await new Promise(r => setTimeout(r, 0));
}

// ─── tests ────────────────────────────────────────────────────────────────────

describe('installFilterChips', () => {
  let store: ReturnType<typeof makeStore>;
  let rpc: RpcClient;
  let dom: ReturnType<typeof makeDom>;

  beforeEach(() => {
    _resetCachesForTest();
    store = makeStore();
    rpc = makeRpc();
    dom = makeDom();
  });

  // 1. Empty query → #chips is empty, #autocomplete is hidden.
  it('1. empty query → chips empty, autocomplete hidden', () => {
    installFilterChips({ ...dom, store, rpc });
    expect(dom.chipsRoot.children.length).toBe(0);
    expect(dom.autocompleteRoot.hidden).toBe(true);
  });

  // 2. site:foo.com bar → one chip, bar stays in query.
  it('2. site:foo.com bar → one site chip', () => {
    store._state.query = 'site:foo.com bar';
    installFilterChips({ ...dom, store, rpc });
    // Notify manually to trigger initial render (store already has query).
    store._notify();

    const chips = dom.chipsRoot.querySelectorAll<HTMLElement>('.chip');
    expect(chips.length).toBe(1);
    expect(chips[0].dataset['kind']).toBe('site');
    expect(chips[0].dataset['value']).toBe('foo.com');
    expect(chips[0].querySelector('.chip-label')!.textContent).toBe('site:foo.com');
  });

  // 3. Multiple site: values → two chips.
  it('3. site:a.com site:b.com → two site chips', () => {
    installFilterChips({ ...dom, store, rpc });
    store.setQuery('site:a.com site:b.com');

    const chips = dom.chipsRoot.querySelectorAll('.chip');
    expect(chips.length).toBe(2);
  });

  // 4. @tabs @bookmarks → two source chips.
  it('4. @tabs @bookmarks → two source chips', () => {
    installFilterChips({ ...dom, store, rpc });
    store.setQuery('@tabs @bookmarks');

    const chips = dom.chipsRoot.querySelectorAll<HTMLElement>('.chip');
    expect(chips.length).toBe(2);
    const labels = Array.from(chips).map(c => c.querySelector('.chip-label')!.textContent);
    expect(labels).toContain('@tabs');
    expect(labels).toContain('@bookmarks');
  });

  // 5. today → timePhrase chip.
  it('5. "today" → timePhrase chip', () => {
    installFilterChips({ ...dom, store, rpc });
    store.setQuery('today');

    const chips = dom.chipsRoot.querySelectorAll<HTMLElement>('.chip');
    expect(chips.length).toBe(1);
    expect(chips[0].dataset['kind']).toBe('timePhrase');
    expect(chips[0].querySelector('.chip-label')!.textContent).toBe('today');
  });

  // 6. before:2025-01-01 → chip renders "before:2025-01-01".
  it('6. before:2025-01-01 → before chip with ISO date', () => {
    installFilterChips({ ...dom, store, rpc });
    store.setQuery('before:2025-01-01');

    const chips = dom.chipsRoot.querySelectorAll<HTMLElement>('.chip');
    expect(chips.length).toBe(1);
    expect(chips[0].dataset['kind']).toBe('before');
    expect(chips[0].querySelector('.chip-label')!.textContent).toBe('before:2025-01-01');
  });

  // 7. Chip removal: click × on site:foo.com chip.
  it('7. chip removal removes token from query', () => {
    installFilterChips({ ...dom, store, rpc });
    store.setQuery('site:foo.com bar');

    const removeBtn = dom.chipsRoot.querySelector<HTMLButtonElement>('.chip-remove')!;
    removeBtn.click();

    expect(store.setQuery).toHaveBeenCalledWith('bar');
  });

  // 8. Autocomplete trigger: site:f → RPC top-domains called.
  it('8. site:f trigger → top-domains RPC called and dropdown renders', async () => {
    installFilterChips({ ...dom, store, rpc });
    fireInput(dom.input, 'site:f');
    await flush();

    expect(rpc).toHaveBeenCalledWith('top-domains', 20);
    expect(dom.autocompleteRoot.hidden).toBe(false);
    const items = dom.autocompleteRoot.querySelectorAll('.ac-item');
    expect(items.length).toBeGreaterThan(0);
    // All items should contain "f" (prefix match on "foo.com")
    const texts = Array.from(items).map(li => li.textContent);
    expect(texts.some(t => t?.includes('f'))).toBe(true);
  });

  // 9. Autocomplete cache: two triggers within 60s → RPC called once.
  it('9. cache: two rapid triggers → only one RPC call', async () => {
    installFilterChips({ ...dom, store, rpc });
    fireInput(dom.input, 'site:');
    await flush();
    fireInput(dom.input, 'site:f');
    await flush();

    const calls = (rpc as ReturnType<typeof vi.fn>).mock.calls.filter(
      (c: unknown[]) => c[0] === 'top-domains'
    );
    expect(calls.length).toBe(1);
  });

  // 10. Enter with highlighted item → inserts it.
  it('10. autocomplete Enter inserts highlighted item', async () => {
    installFilterChips({ ...dom, store, rpc });
    fireInput(dom.input, 'site:');
    await flush();

    // Highlight index 0 → 'example.com'
    dom.input.dispatchEvent(key('Enter'));

    expect(dom.input.value).toBe('site:example.com');
    expect(store.setQuery).toHaveBeenCalledWith('site:example.com');
    expect(dom.autocompleteRoot.hidden).toBe(true);
  });

  // 11. Escape hides dropdown, does not call setQuery.
  it('11. autocomplete Escape hides dropdown, no setQuery', async () => {
    installFilterChips({ ...dom, store, rpc });
    fireInput(dom.input, 'site:');
    await flush();

    expect(dom.autocompleteRoot.hidden).toBe(false);
    dom.input.dispatchEvent(key('Escape'));

    expect(dom.autocompleteRoot.hidden).toBe(true);
    expect(store.setQuery).not.toHaveBeenCalled();
  });

  // 12. tag: prefix → dropdown does NOT show.
  it('12. tag: prefix → no dropdown (Phase 4 stub)', async () => {
    installFilterChips({ ...dom, store, rpc });
    fireInput(dom.input, 'tag:something');
    await flush();

    expect(dom.autocompleteRoot.hidden).toBe(true);
    const domainCalls = (rpc as ReturnType<typeof vi.fn>).mock.calls.filter(
      (c: unknown[]) => c[0] === 'top-domains'
    );
    expect(domainCalls.length).toBe(0);
  });

  // 13. ArrowDown in autocomplete moves highlight and stopPropagation fires.
  it('13. ArrowDown moves highlight and stops propagation', async () => {
    installFilterChips({ ...dom, store, rpc });
    fireInput(dom.input, 'site:');
    await flush();

    const parentSpy = vi.fn();
    document.body.addEventListener('keydown', parentSpy);

    const evt = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    const stopSpy = vi.spyOn(evt, 'stopPropagation');
    dom.input.dispatchEvent(evt);

    expect(stopSpy).toHaveBeenCalled();
    // Parent should NOT receive the event (stopped).
    expect(parentSpy).not.toHaveBeenCalled();

    // Highlight should move from 0 to 1.
    const items = dom.autocompleteRoot.querySelectorAll('.ac-item');
    expect(items[1].classList.contains('ac-highlight')).toBe(true);

    document.body.removeEventListener('keydown', parentSpy);
  });

  // 14. Non-filter query → dropdown hidden.
  it('14. "hello world" → dropdown stays hidden', async () => {
    installFilterChips({ ...dom, store, rpc });
    fireInput(dom.input, 'hello world');
    await flush();

    expect(dom.autocompleteRoot.hidden).toBe(true);
  });
});
