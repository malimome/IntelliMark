// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Store, PopupState, RpcClient } from '../../../../src/ui/popup/state.js';
import { installKeyboard } from '../../../../src/ui/popup/keyboard.js';
import type { RankedResult } from '../../../../src/query/engine.js';

// ─── helpers ────────────────────────────────────────────────────────────────

type Source = 'tab' | 'bookmark' | 'history';

function makeResult(id: string, source: Source): RankedResult {
  return {
    id,
    source,
    title: `Title ${id}`,
    url: `https://example.com/${id}`,
    canonicalUrl: `https://example.com/${id}`,
    score: 0.5,
    matchedFactors: [],
    factors: { semantic: 0, lex: 0, title_prefix: 0, source: 0, recency: 0, domain_boost: 0 },
  };
}

const BASE_RESULTS = [
  makeResult('a', 'tab'),
  makeResult('b', 'bookmark'),
  makeResult('c', 'history'),
];

function makeStore(initial: Partial<PopupState> = {}): Store & { _state: PopupState } {
  const subs = new Set<() => void>();
  const _state: PopupState = {
    query: '',
    loading: false,
    results: [...BASE_RESULTS],
    refineToken: null,
    highlight: 0,
    selected: new Set<string>(),
    overlay: false,
    whyOpen: null,
    ...initial,
  };

  function notify(): void { for (const fn of subs) fn(); }

  const store: Store & { _state: PopupState } = {
    _state,
    state: () => _state,
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    setQuery: vi.fn((q: string) => { _state.query = q; notify(); }),
    dismissBanner: vi.fn(),
    setHighlight: vi.fn((i: number) => {
      const len = _state.results.length;
      _state.highlight = len === 0 ? 0 : Math.max(0, Math.min(i, len - 1));
      notify();
    }),
    toggleSelect: vi.fn((id: string) => {
      if (_state.selected.has(id)) { _state.selected.delete(id); } else { _state.selected.add(id); }
      notify();
    }),
    clearSelection: vi.fn(() => { _state.selected.clear(); notify(); }),
    getSelectedOrHighlighted: vi.fn(() => {
      if (_state.selected.size > 0) return Array.from(_state.selected);
      const id = _state.results[_state.highlight]?.id;
      return id ? [id] : [];
    }),
    setOverlay: vi.fn((v: boolean) => { _state.overlay = v; notify(); }),
    toggleWhy: vi.fn((id: string) => { _state.whyOpen = _state.whyOpen === id ? null : id; notify(); }),
    closeWhy: vi.fn(() => { _state.whyOpen = null; notify(); }),
    reorderResults: vi.fn(),
  };

  return store;
}

function makeRpc(): { rpc: RpcClient; calls: Array<[string, ...unknown[]]> } {
  const calls: Array<[string, ...unknown[]]> = [];
  const rpc = vi.fn((method: string, ...args: unknown[]) => {
    calls.push([method, ...args]);
    return Promise.resolve({});
  }) as unknown as RpcClient;
  return { rpc, calls };
}

function key(k: string, opts: KeyboardEventInit = {}): KeyboardEvent {
  return new KeyboardEvent('keydown', { key: k, bubbles: true, ...opts });
}

// ─── tests ───────────────────────────────────────────────────────────────────

describe('installKeyboard', () => {
  let root: HTMLElement;
  let store: Store & { _state: PopupState };
  let rpc: RpcClient;
  let calls: Array<[string, ...unknown[]]>;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    store = makeStore();
    ({ rpc, calls } = makeRpc());
    installKeyboard(root, store, rpc);
  });

  // 1. ↓ moves highlight with wrap; no results → no-op
  it('1a. ArrowDown moves highlight 0→1→2→0 (wrap)', () => {
    root.dispatchEvent(key('ArrowDown'));
    expect(store._state.highlight).toBe(1);
    root.dispatchEvent(key('ArrowDown'));
    expect(store._state.highlight).toBe(2);
    root.dispatchEvent(key('ArrowDown'));
    expect(store._state.highlight).toBe(0);
  });

  it('1b. ArrowDown with no results is a no-op (does not throw)', () => {
    store._state.results = [];
    expect(() => root.dispatchEvent(key('ArrowDown'))).not.toThrow();
    expect(store._state.highlight).toBe(0);
  });

  // 2. ↑ from 0 wraps to length-1
  it('2. ArrowUp from 0 wraps to length-1', () => {
    root.dispatchEvent(key('ArrowUp'));
    expect(store._state.highlight).toBe(2);
  });

  // 3. Enter → smart-open on highlighted id
  it('3. Enter calls smart-open with highlighted id', async () => {
    root.dispatchEvent(key('Enter'));
    await Promise.resolve();
    expect(calls[0]).toEqual(['smart-open', 'a']);
  });

  // 4. Ctrl+Enter with empty selection uses highlighted id
  it('4. Ctrl+Enter with no selection uses highlighted id', async () => {
    root.dispatchEvent(key('Enter', { ctrlKey: true }));
    await Promise.resolve();
    expect(calls[0]).toEqual(['open-in-background', ['a']]);
  });

  // 5. Ctrl+Enter with selection
  it('5. Ctrl+Enter uses selected ids when non-empty', async () => {
    // Select b, then c
    root.dispatchEvent(key('ArrowDown'));      // highlight → 1 (b)
    root.dispatchEvent(key(' '));              // select b
    root.dispatchEvent(key('ArrowDown'));      // highlight → 2 (c)
    root.dispatchEvent(key(' '));              // select c

    root.dispatchEvent(key('Enter', { ctrlKey: true }));
    await Promise.resolve();
    expect(calls.at(-1)).toEqual(['open-in-background', ['b', 'c']]);
  });

  // 6. Shift+Enter → force-navigate
  it('6. Shift+Enter calls force-navigate with highlighted id', async () => {
    root.dispatchEvent(key('Enter', { shiftKey: true }));
    await Promise.resolve();
    expect(calls[0]).toEqual(['force-navigate', 'a']);
  });

  // 7. Space toggles selection
  it('7. Space toggles selection (in, then out)', () => {
    root.dispatchEvent(key('ArrowDown')); // highlight → b
    root.dispatchEvent(key(' '));
    expect(store._state.selected.has('b')).toBe(true);
    root.dispatchEvent(key(' '));
    expect(store._state.selected.has('b')).toBe(false);
  });

  // 8. ? toggles overlay
  it('8. ? opens overlay; second ? closes it', () => {
    expect(store._state.overlay).toBe(false);
    root.dispatchEvent(key('?'));
    expect(store._state.overlay).toBe(true);
    root.dispatchEvent(key('?'));
    expect(store._state.overlay).toBe(false);
  });

  // 9. Esc priority chain
  it('9. Esc: overlay → whyOpen → selection → query → no-op', () => {
    // Seed: overlay open + whyOpen + selection + query
    store._state.overlay = true;
    store._state.whyOpen = 'a';
    store._state.selected.add('b');
    store._state.query = 'hello';

    root.dispatchEvent(key('Escape'));
    expect(store._state.overlay).toBe(false);
    expect(store._state.whyOpen).toBe('a');        // NOT cleared yet
    expect(store._state.selected.size).toBe(1);   // NOT cleared
    expect(store._state.query).toBe('hello');       // NOT cleared

    root.dispatchEvent(key('Escape'));
    expect(store._state.whyOpen).toBe(null);       // now cleared
    expect(store._state.selected.size).toBe(1);   // still set
    expect(store._state.query).toBe('hello');       // still set

    root.dispatchEvent(key('Escape'));
    expect(store._state.selected.size).toBe(0);
    expect(store._state.query).toBe('hello');       // still set

    root.dispatchEvent(key('Escape'));
    expect(store.setQuery).toHaveBeenCalledWith('');

    // setQuery mock doesn't clear the string, but verify it was called
    expect(vi.mocked(store.setQuery).mock.calls.at(-1)).toEqual(['']);

    // Final Esc with empty state → no additional calls
    store._state.query = '';
    const callCountBefore = vi.mocked(store.setQuery).mock.calls.length;
    root.dispatchEvent(key('Escape'));
    expect(vi.mocked(store.setQuery).mock.calls.length).toBe(callCountBefore);
  });

  // 10. Click on .result → smart-open
  it('10. Click on .result[data-result-id="b"] calls smart-open("b")', async () => {
    const row = document.createElement('li');
    row.className = 'result';
    row.dataset['resultId'] = 'b';
    root.appendChild(row);

    row.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Promise.resolve();
    expect(calls[0]).toEqual(['smart-open', 'b']);
  });

  // 11. Space in input does NOT toggle selection
  it('11. Space while focus is in the input does not toggle selection', () => {
    const input = document.createElement('input');
    root.appendChild(input);

    const spaceInInput = new KeyboardEvent('keydown', {
      key: ' ',
      bubbles: true,
    });
    Object.defineProperty(spaceInInput, 'target', { value: input, configurable: true });
    input.dispatchEvent(spaceInInput);

    expect(store._state.selected.size).toBe(0);
  });

  // 12. Enter with no results → no RPC call
  it('12. Enter with no results does not call any RPC', async () => {
    store._state.results = [];
    root.dispatchEvent(key('Enter'));
    await Promise.resolve();
    expect(calls.length).toBe(0);
  });

  // 13. Esc with focus on input still runs the priority chain correctly
  it('13. Esc with focus on input (overlay open) closes overlay only', async () => {
    const input = document.createElement('input');
    root.appendChild(input);

    // Seed: overlay open + selection + query
    store._state.overlay = true;
    store._state.selected.add('b');
    store._state.query = 'hello';

    // Focus on input and dispatch Esc
    input.focus();
    const escEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    Object.defineProperty(escEvent, 'target', { value: input, configurable: true });
    input.dispatchEvent(escEvent);

    // Priority chain: overlay closes, selection and query are NOT cleared
    expect(store._state.overlay).toBe(false);
    expect(store._state.selected.size).toBe(1);
    expect(store._state.query).toBe('hello');
  });
});
