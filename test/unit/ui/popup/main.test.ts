// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { RankedResult } from '../../../../src/query/engine.js';

// ─── mocks (hoisted before any import resolution) ────────────────────────────

const mockRpc = vi.fn();
const mockTabsCreate = vi.fn(async () => ({}));
const mockAddListener = vi.fn();
const mockGetURL = vi.fn((path: string) => `chrome-extension://fake/${path}`);
const mockGetFeatureFlag = vi.fn(async (name: string): Promise<boolean> => { void name; return false; });

vi.mock('../../../../src/ui/shared/rpc.js', () => ({ rpc: mockRpc }));
vi.mock('../../../../src/platform/index.js', () => ({
  browser: {
    tabs: { create: mockTabsCreate },
    runtime: {
      onMessage: { addListener: mockAddListener },
      getURL: mockGetURL,
    },
  },
}));
vi.mock('../../../../src/shared/features.js', () => ({
  getFeatureFlag: (name: string) => mockGetFeatureFlag(name),
}));

// ─── helpers ──────────────────────────────────────────────────────────────────

const MOCK_TRACE = {
  rewrite: { normalized: '' },
  filters: { text: '' },
  candidateCount: 3,
  scored: 3,
  kept: 3,
  ms: 0,
};

function makeResult(id: string): RankedResult {
  return {
    id,
    source: 'bookmark',
    title: `Title ${id}`,
    url: `https://example.com/${id}`,
    canonicalUrl: `https://example.com/${id}`,
    score: 0.5,
    matchedFactors: [],
    factors: { semantic: 0, lex: 0, title_prefix: 0, source: 0, recency: 0, domain_boost: 0 },
  };
}

function setHtmlFixture(): void {
  document.body.innerHTML = `
    <main id="app">
      <div id="banner"></div>
      <div id="toolbar"><button id="pin-tab">📌</button></div>
      <div id="chips"></div>
      <div id="search"></div>
      <div id="autocomplete" hidden></div>
      <div id="results"></div>
      <div id="why-popover-root"></div>
      <div id="error" hidden></div>
    </main>
    <div id="overlay" hidden></div>
  `;
}

async function flush(n = 20): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve();
}

/** Returns the id attributes of all rendered result rows in DOM order (excludes .why buttons). */
function getRenderedResultIds(): string[] {
  return Array.from(document.querySelectorAll('.result[data-result-id], .dominant[data-result-id]'))
    .map(el => el.getAttribute('data-result-id')!);
}

/** Get the registered refine-ready listener registered by boot(). */
function getMessageListener(): (msg: unknown) => boolean | void {
  const calls = vi.mocked(mockAddListener).mock.calls;
  if (calls.length === 0) throw new Error('onMessage.addListener was not called');
  return calls[0][0] as (msg: unknown) => boolean | void;
}

// ─── tests ────────────────────────────────────────────────────────────────────

describe('popup main — refine-ready UX', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    setHtmlFixture();
    vi.useFakeTimers();
    // TAB_DEDUP off by default so existing tests are unaffected.
    mockGetFeatureFlag.mockResolvedValue(false);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ── 1. immediate reorder: matching token, cursor not moved, input focused ──

  it('1. matching token + cursor not moved + input focused → reorder immediately; pill stays hidden', async () => {
    const TOKEN = 'tok-1';
    const results = [makeResult('r1'), makeResult('r2'), makeResult('r3')];

    mockRpc.mockImplementation(async (method: string) => {
      if (method === 'banner-state') return undefined;
      if (method === 'search') return { results, trace: MOCK_TRACE, refineToken: TOKEN };
      return undefined;
    });

    const { getPopupRefineStateForTest } = await import('../../../../src/ui/popup/main.js');
    await flush();

    // Type a query with the input focused.
    const input = document.querySelector<HTMLInputElement>('#search input')!;
    input.focus();
    input.value = 'react';
    input.dispatchEvent(new Event('input'));

    // Advance past 80 ms debounce, let the search RPC promise resolve.
    await vi.advanceTimersByTimeAsync(200);
    await flush();

    expect(getPopupRefineStateForTest().currentRefineToken).toBe(TOKEN);
    expect(document.activeElement).toBe(input);

    // Send refine-ready with reversed order while cursor is unmoved.
    const listener = getMessageListener();
    listener({ type: 'refine-ready', refineToken: TOKEN, orderedIds: ['r3', 'r2', 'r1'] });
    await flush();

    // All results are 'bookmark' source → order in section = order in _state.results.
    const ids = getRenderedResultIds();
    expect(ids[0]).toBe('r3');
    expect(ids[1]).toBe('r2');
    expect(ids[2]).toBe('r1');

    // Pill should remain hidden.
    const pill = document.querySelector<HTMLButtonElement>('.refine-pill')!;
    expect(pill.hidden).toBe(true);
    expect(getPopupRefineStateForTest().pendingRefine).toBeNull();
  });

  // ── 2. pill shown: matching token but cursor moved (ArrowDown) ────────────

  it('2. matching token + cursor moved after search → pill shown; results unchanged; clicking pill applies order', async () => {
    const TOKEN = 'tok-2';
    const results = [makeResult('r1'), makeResult('r2'), makeResult('r3')];

    mockRpc.mockImplementation(async (method: string) => {
      if (method === 'banner-state') return undefined;
      if (method === 'search') return { results, trace: MOCK_TRACE, refineToken: TOKEN };
      return undefined;
    });

    const { getPopupRefineStateForTest } = await import('../../../../src/ui/popup/main.js');
    await flush();

    // Type a query.
    const input = document.querySelector<HTMLInputElement>('#search input')!;
    input.value = 'react';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(200);
    await flush();

    expect(getPopupRefineStateForTest().currentRefineToken).toBe(TOKEN);

    // Simulate ArrowDown — cursor moved.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(getPopupRefineStateForTest().cursorMovedSinceSearch).toBe(true);

    // Send refine-ready — should stash, not apply.
    const listener = getMessageListener();
    listener({ type: 'refine-ready', refineToken: TOKEN, orderedIds: ['r3', 'r2', 'r1'] });
    await flush();

    // Results must be unchanged (still r1, r2, r3).
    const idsBeforePill = getRenderedResultIds();
    expect(idsBeforePill[0]).toBe('r1');

    // Pill should be visible.
    const pill = document.querySelector<HTMLButtonElement>('.refine-pill')!;
    expect(pill.hidden).toBe(false);
    expect(getPopupRefineStateForTest().pendingRefine).not.toBeNull();

    // Click pill → apply stashed order.
    pill.click();
    await flush();

    const idsAfterPill = getRenderedResultIds();
    expect(idsAfterPill[0]).toBe('r3');
    expect(idsAfterPill[1]).toBe('r2');
    expect(idsAfterPill[2]).toBe('r1');

    // Pill hidden again.
    expect(pill.hidden).toBe(true);
    expect(getPopupRefineStateForTest().pendingRefine).toBeNull();
  });

  // ── 3. mismatched token → ignored ─────────────────────────────────────────

  it('3. refine-ready with mismatched token → ignored (no reorder, no pill)', async () => {
    const TOKEN = 'tok-3-real';
    const results = [makeResult('r1'), makeResult('r2'), makeResult('r3')];

    mockRpc.mockImplementation(async (method: string) => {
      if (method === 'banner-state') return undefined;
      if (method === 'search') return { results, trace: MOCK_TRACE, refineToken: TOKEN };
      return undefined;
    });

    const { getPopupRefineStateForTest } = await import('../../../../src/ui/popup/main.js');
    await flush();

    const input = document.querySelector<HTMLInputElement>('#search input')!;
    input.focus();
    input.value = 'react';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(200);
    await flush();

    const idsBefore = getRenderedResultIds();

    // Send with wrong token.
    const listener = getMessageListener();
    listener({ type: 'refine-ready', refineToken: 'tok-WRONG', orderedIds: ['r3', 'r2', 'r1'] });
    await flush();

    // Order unchanged.
    expect(getRenderedResultIds()).toEqual(idsBefore);

    // Pill stays hidden.
    const pill = document.querySelector<HTMLButtonElement>('.refine-pill')!;
    expect(pill.hidden).toBe(true);
    expect(getPopupRefineStateForTest().pendingRefine).toBeNull();
  });

  // ── 4. new keystroke clears pending refine and hides pill ─────────────────

  it('4. new keystroke after pending refine → pill hidden, pendingRefine cleared', async () => {
    const TOKEN = 'tok-4';
    const results = [makeResult('r1'), makeResult('r2'), makeResult('r3')];
    let searchCount = 0;

    mockRpc.mockImplementation(async (method: string) => {
      if (method === 'banner-state') return undefined;
      if (method === 'search') {
        searchCount++;
        return { results, trace: MOCK_TRACE, refineToken: searchCount === 1 ? TOKEN : 'tok-4b' };
      }
      return undefined;
    });

    const { getPopupRefineStateForTest } = await import('../../../../src/ui/popup/main.js');
    await flush();

    const input = document.querySelector<HTMLInputElement>('#search input')!;
    input.value = 'react';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(200);
    await flush();

    // Simulate ArrowDown to stash a pending refine.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    const listener = getMessageListener();
    listener({ type: 'refine-ready', refineToken: TOKEN, orderedIds: ['r3', 'r2', 'r1'] });
    await flush();

    const pill = document.querySelector<HTMLButtonElement>('.refine-pill')!;
    expect(pill.hidden).toBe(false);
    expect(getPopupRefineStateForTest().pendingRefine).not.toBeNull();

    // New keystroke.
    input.value = 'react h';
    input.dispatchEvent(new Event('input'));
    await flush();

    // Pill hidden and pending cleared.
    expect(pill.hidden).toBe(true);
    expect(getPopupRefineStateForTest().pendingRefine).toBeNull();
    expect(getPopupRefineStateForTest().currentRefineToken).toBeNull();
    expect(getPopupRefineStateForTest().cursorMovedSinceSearch).toBe(false);
  });

  // ── 5. stale message after re-search → ignored ───────────────────────────

  it('5. stale refine-ready (old token) after re-search → ignored', async () => {
    const TOKENS = ['tok-5a', 'tok-5b'];
    let searchIdx = 0;
    const results = [makeResult('r1'), makeResult('r2'), makeResult('r3')];

    mockRpc.mockImplementation(async (method: string) => {
      if (method === 'banner-state') return undefined;
      if (method === 'search') {
        const refineToken = TOKENS[searchIdx < TOKENS.length ? searchIdx++ : TOKENS.length - 1];
        return { results, trace: MOCK_TRACE, refineToken };
      }
      return undefined;
    });

    const { getPopupRefineStateForTest } = await import('../../../../src/ui/popup/main.js');
    await flush();

    const input = document.querySelector<HTMLInputElement>('#search input')!;
    input.focus();

    // First search.
    input.value = 'react';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(200);
    await flush();
    expect(getPopupRefineStateForTest().currentRefineToken).toBe('tok-5a');

    // Second search (new keystroke resets token then search sets tok-5b).
    input.value = 'redux';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(200);
    await flush();
    expect(getPopupRefineStateForTest().currentRefineToken).toBe('tok-5b');

    const idsBefore = getRenderedResultIds();

    // Send stale message with first token.
    const listener = getMessageListener();
    listener({ type: 'refine-ready', refineToken: 'tok-5a', orderedIds: ['r3', 'r2', 'r1'] });
    await flush();

    // Nothing should change.
    expect(getRenderedResultIds()).toEqual(idsBefore);
    const pill = document.querySelector<HTMLButtonElement>('.refine-pill')!;
    expect(pill.hidden).toBe(true);
  });

  // ── 6. out-of-order responses: B resolves before A → refineToken stays B ──

  it('6. out-of-order: search-B response arrives before search-A → refineToken = B, A token ignored', async () => {
    const TOKEN_A = 'tok-race-A';
    const TOKEN_B = 'tok-race-B';

    let resolveA!: (r: { results: RankedResult[]; trace: typeof MOCK_TRACE; refineToken: string }) => void;
    let resolveB!: (r: { results: RankedResult[]; trace: typeof MOCK_TRACE; refineToken: string }) => void;
    let callCount = 0;

    mockRpc.mockImplementation(async (method: string) => {
      if (method === 'banner-state') return undefined;
      if (method === 'search') {
        callCount++;
        if (callCount === 1) return new Promise((res) => { resolveA = res as typeof resolveA; });
        return new Promise((res) => { resolveB = res as typeof resolveB; });
      }
      return undefined;
    });

    const { getPopupRefineStateForTest } = await import('../../../../src/ui/popup/main.js');
    await flush();

    const input = document.querySelector<HTMLInputElement>('#search input')!;
    input.focus();

    // Launch search-A ("a").
    input.value = 'a';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(200);
    await flush();

    // Launch search-B ("ab") — supersedes A.
    input.value = 'ab';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(200);
    await flush();

    // Resolve B first (arrives early despite being newer).
    resolveB({ results: [makeResult('rB1')], trace: MOCK_TRACE, refineToken: TOKEN_B });
    await flush();
    expect(getPopupRefineStateForTest().currentRefineToken).toBe(TOKEN_B);

    // Resolve A late — stale, must be discarded by the latest-gate.
    resolveA({ results: [makeResult('rA1')], trace: MOCK_TRACE, refineToken: TOKEN_A });
    await flush();
    expect(getPopupRefineStateForTest().currentRefineToken).toBe(TOKEN_B);

    const listener = getMessageListener();

    // refine-ready with A's token → pill NOT shown.
    listener({ type: 'refine-ready', refineToken: TOKEN_A, orderedIds: ['rB1'] });
    await flush();
    const pill = document.querySelector<HTMLButtonElement>('.refine-pill')!;
    expect(pill.hidden).toBe(true);

    // Move cursor so next refine-ready goes to pending/pill path.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));

    // refine-ready with B's token → pill shown.
    listener({ type: 'refine-ready', refineToken: TOKEN_B, orderedIds: ['rB1'] });
    await flush();
    expect(pill.hidden).toBe(false);
  });
});

// ─── TAB_DEDUP banner integration-lite ───────────────────────────────────────

describe('popup main — dedup banner integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    setHtmlFixture();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('TAB_DEDUP flag off → banner not installed; no dedup RPC calls', async () => {
    mockGetFeatureFlag.mockResolvedValue(false);
    mockRpc.mockImplementation(async (method: string) => {
      if (method === 'banner-state') return undefined;
      return undefined;
    });

    await import('../../../../src/ui/popup/main.js');
    await flush();

    // Advance past any debounce timers.
    await vi.advanceTimersByTimeAsync(600);
    await flush();

    const calls = mockRpc.mock.calls.map((c) => c[0]);
    expect(calls).not.toContain('tab-dedup-detect');
    expect(calls).not.toContain('tab-dedup-close');
    expect(document.getElementById('dedup-banner-container')).toBeNull();
  });

  it('TAB_DEDUP flag on → tab-dedup-detect called once on load', async () => {
    mockGetFeatureFlag.mockImplementation(async (name: string) => name === 'TAB_DEDUP');
    mockRpc.mockImplementation(async (method: string) => {
      if (method === 'banner-state') return undefined;
      if (method === 'tab-dedup-detect') return [];
      return undefined;
    });

    await import('../../../../src/ui/popup/main.js');
    await flush();

    // Allow the getFeatureFlag promise + installDedupBanner.refresh() to resolve.
    await vi.advanceTimersByTimeAsync(100);
    await flush();

    const dedupCalls = mockRpc.mock.calls.filter((c) => c[0] === 'tab-dedup-detect');
    expect(dedupCalls.length).toBeGreaterThanOrEqual(1);
    expect(document.getElementById('dedup-banner-container')).not.toBeNull();
  });
});
