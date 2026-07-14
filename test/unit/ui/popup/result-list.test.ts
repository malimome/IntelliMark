// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import type { PopupState } from '../../../../src/ui/popup/state.js';
import { mountResultList } from '../../../../src/ui/popup/result-list.js';
import type { Store } from '../../../../src/ui/popup/state.js';
import type { RankedResult } from '../../../../src/query/engine.js';

type Source = 'tab' | 'bookmark' | 'history';

function makeResult(overrides: Partial<RankedResult> & { source: Source }): RankedResult {
  return {
    id: overrides.id ?? 'id-' + Math.random().toString(36).slice(2),
    source: overrides.source,
    title: overrides.title ?? 'Test Title',
    url: overrides.url ?? 'https://example.com/path',
    canonicalUrl: overrides.canonicalUrl ?? 'https://example.com/path',
    score: overrides.score ?? 0.5,
    matchedFactors: overrides.matchedFactors ?? [],
    factors: overrides.factors ?? { semantic: 0, lex: 0, title_prefix: 0, source: 0, recency: 0, domain_boost: 0 },
  };
}

function makeStore(initial: Partial<PopupState> = {}): { store: Store; notify: () => void; state: PopupState } {
  const subs = new Set<() => void>();
  const state: PopupState = {
    query: '',
    loading: false,
    results: [],
    refineToken: null,
    highlight: 0,
    selected: new Set(),
    overlay: false,
    whyOpen: null,
    ...initial,
  };
  const store: Store = {
    state: () => state,
    subscribe(fn) {
      subs.add(fn);
      return () => { subs.delete(fn); };
    },
    setQuery: vi.fn(),
    dismissBanner: vi.fn(),
    setHighlight: vi.fn((i: number) => { state.highlight = i; }),
    toggleSelect: vi.fn(),
    clearSelection: vi.fn(),
    getSelectedOrHighlighted: vi.fn(() => []),
    setOverlay: vi.fn(),
    toggleWhy: vi.fn(),
    closeWhy: vi.fn(),
    reorderResults: vi.fn(),
  };
  return {
    store,
    notify: () => { subs.forEach(f => f()); },
    state,
  };
}

function makeRoot(): HTMLElement {
  return document.createElement('div');
}

describe('mountResultList', () => {
  it('1. empty query shows hint, no sections', () => {
    const { store } = makeStore({ query: '', results: [] });
    const root = makeRoot();
    mountResultList(root, store);
    expect(root.querySelector('.hint')?.textContent).toContain('Type to search');
    expect(root.querySelectorAll('section').length).toBe(0);
  });

  it('2a. loading with no results renders "Searching…"', () => {
    const { store } = makeStore({ query: 'foo', loading: true, results: [] });
    const root = makeRoot();
    mountResultList(root, store);
    expect(root.querySelector('.loading')?.textContent).toBe('Searching…');
  });

  it('2b. loading with prior results keeps them visible (no clear)', () => {
    const { store, state, notify } = makeStore({
      query: 'foo',
      loading: false,
      results: [makeResult({ source: 'tab', title: 'Prior result' })],
    });
    const root = makeRoot();
    mountResultList(root, store);
    expect(root.querySelector('.title')?.textContent).toBe('Prior result');

    // Now start loading with empty results — prior results should stay
    state.loading = true;
    state.results = [];
    notify();
    expect(root.querySelector('.title')?.textContent).toBe('Prior result');
  });

  it('3. below-floor: non-empty query, no results, not loading → empty state', () => {
    const { store } = makeStore({ query: 'foo', loading: false, results: [] });
    const root = makeRoot();
    mountResultList(root, store);
    expect(root.querySelector('.empty')?.textContent).toContain('No confident matches');
    expect(root.querySelector('.empty code')?.textContent).toContain('@history');
  });

  it('4. three-source render: 2 per source → three sections in order with correct counts', () => {
    const results: RankedResult[] = [
      makeResult({ source: 'tab', score: 0.9 }),
      makeResult({ source: 'tab', score: 0.8 }),
      makeResult({ source: 'bookmark', score: 0.7 }),
      makeResult({ source: 'bookmark', score: 0.6 }),
      makeResult({ source: 'history', score: 0.5 }),
      makeResult({ source: 'history', score: 0.4 }),
    ];
    const { store } = makeStore({ query: 'foo', results });
    const root = makeRoot();
    mountResultList(root, store);

    const sections = root.querySelectorAll('section.results-group');
    expect(sections.length).toBe(3);
    expect(sections[0].getAttribute('data-source')).toBe('tab');
    expect(sections[1].getAttribute('data-source')).toBe('bookmark');
    expect(sections[2].getAttribute('data-source')).toBe('history');

    const counts = Array.from(sections).map(s => s.querySelector('.count')?.textContent);
    expect(counts).toEqual(['2', '2', '2']);

    expect(root.querySelector('.dominant')).toBeNull();
  });

  it('5. dominant break-out: score > 2× next → dominant card rendered, absent from sections', () => {
    const r0 = makeResult({ source: 'tab', score: 1.0, id: 'dom-id' });
    const r1 = makeResult({ source: 'tab', score: 0.3 });
    const { store } = makeStore({ query: 'foo', results: [r0, r1] });
    const root = makeRoot();
    mountResultList(root, store);

    const dominant = root.querySelector('.dominant');
    expect(dominant).not.toBeNull();
    expect(dominant?.getAttribute('data-result-index')).toBe('0');
    expect(dominant?.getAttribute('data-result-id')).toBe('dom-id');

    // r0 should not appear in sections
    const sectionItems = root.querySelectorAll('.result[data-result-id="dom-id"]');
    expect(sectionItems.length).toBe(0);
  });

  it('6a. dominant threshold: exactly 2× (0.6 vs 0.3) → NOT dominant (strict >)', () => {
    const r0 = makeResult({ source: 'tab', score: 0.6 });
    const r1 = makeResult({ source: 'tab', score: 0.3 });
    const { store } = makeStore({ query: 'foo', results: [r0, r1] });
    const root = makeRoot();
    mountResultList(root, store);
    expect(root.querySelector('.dominant')).toBeNull();
  });

  it('6b. dominant threshold: 0.61 vs 0.3 → dominant rendered', () => {
    const r0 = makeResult({ source: 'tab', score: 0.61 });
    const r1 = makeResult({ source: 'tab', score: 0.3 });
    const { store } = makeStore({ query: 'foo', results: [r0, r1] });
    const root = makeRoot();
    mountResultList(root, store);
    expect(root.querySelector('.dominant')).not.toBeNull();
  });

  it('7. empty section skipped: 2 tabs, 0 bookmarks, 3 history', () => {
    const results: RankedResult[] = [
      makeResult({ source: 'tab', score: 0.9 }),
      makeResult({ source: 'tab', score: 0.8 }),
      makeResult({ source: 'history', score: 0.5 }),
      makeResult({ source: 'history', score: 0.4 }),
      makeResult({ source: 'history', score: 0.3 }),
    ];
    const { store } = makeStore({ query: 'foo', results });
    const root = makeRoot();
    mountResultList(root, store);

    const sections = root.querySelectorAll('section.results-group');
    expect(sections.length).toBe(2);
    expect(sections[0].getAttribute('data-source')).toBe('tab');
    expect(sections[1].getAttribute('data-source')).toBe('history');
    expect(root.querySelector('[data-source="bookmark"]')).toBeNull();
  });

  it('8. data-result-index spans full array (dominant=0, sections continue from 1)', () => {
    const r0 = makeResult({ source: 'tab', score: 1.0, id: 'r0' });
    const r1 = makeResult({ source: 'tab', score: 0.3, id: 'r1' });
    const r2 = makeResult({ source: 'history', score: 0.2, id: 'r2' });
    const { store } = makeStore({ query: 'foo', results: [r0, r1, r2] });
    const root = makeRoot();
    mountResultList(root, store);

    expect(root.querySelector('.dominant')?.getAttribute('data-result-index')).toBe('0');
    expect(root.querySelector('.result[data-result-id="r1"]')?.getAttribute('data-result-index')).toBe('1');
    expect(root.querySelector('.result[data-result-id="r2"]')?.getAttribute('data-result-index')).toBe('2');
  });

  it('9. escapeHtml: XSS title not executed', () => {
    const results: RankedResult[] = [
      makeResult({ source: 'tab', title: '<script>alert(1)</script>', score: 0.5 }),
    ];
    const { store } = makeStore({ query: 'foo', results });
    const root = makeRoot();
    mountResultList(root, store);
    expect(root.querySelector('.title script')).toBeNull();
    expect(root.querySelector('.title')?.textContent).toContain('alert(1)');
  });

  it('10. unmount unsubscribes and clears root; re-notify does not re-render', () => {
    const { store, state, notify } = makeStore({
      query: 'foo',
      results: [makeResult({ source: 'tab' })],
    });
    const root = makeRoot();
    const { unmount } = mountResultList(root, store);
    expect(root.innerHTML).not.toBe('');

    unmount();
    expect(root.innerHTML).toBe('');

    // Mutate state and notify — should not re-render
    state.results = [makeResult({ source: 'tab', title: 'New result' })];
    notify();
    expect(root.innerHTML).toBe('');
  });
});
