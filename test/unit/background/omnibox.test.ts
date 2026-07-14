import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QUERY_DEBOUNCE_MS } from '../../../src/shared/config.js';

vi.mock('../../../src/platform/index.js', () => ({
  browser: {
    runtime: { onMessage: { addListener: vi.fn() } },
    omnibox: {
      onInputChanged: { addListener: vi.fn() },
      onInputEntered: { addListener: vi.fn() },
    },
  },
}));

vi.mock('../../../src/query/engine.js', () => ({
  initEngine: vi.fn(),
  search: vi.fn(),
}));

vi.mock('../../../src/background/actions.js', () => ({
  smartOpen: vi.fn(),
  openInBackground: vi.fn(),
  topDomains: vi.fn(),
  topFolders: vi.fn(),
}));

import { browser } from '../../../src/platform/index.js';
import { search } from '../../../src/query/engine.js';
import { smartOpen } from '../../../src/background/actions.js';
import { installOmnibox } from '../../../src/background/omnibox.js';

type InputChangedFn = (text: string, suggest: (s: unknown[]) => void) => void;
type InputEnteredFn = (content: string) => void;

describe('installOmnibox', () => {
  beforeEach(() => {
    vi.mocked(browser.omnibox!.onInputChanged.addListener).mockClear();
    vi.mocked(browser.omnibox!.onInputEntered.addListener).mockClear();
    vi.mocked(search).mockReset();
    vi.mocked(smartOpen).mockReset();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('registers onInputChanged and onInputEntered listeners', () => {
    installOmnibox();
    expect(browser.omnibox!.onInputChanged.addListener).toHaveBeenCalledTimes(1);
    expect(browser.omnibox!.onInputEntered.addListener).toHaveBeenCalledTimes(1);
  });

  it('debounces rapid input — only fires one search for two quick keystrokes', async () => {
    vi.mocked(search).mockResolvedValue({ results: [], trace: {} as never });
    installOmnibox();

    const suggest = vi.fn();
    const listener = vi.mocked(browser.omnibox!.onInputChanged.addListener).mock.calls[0][0] as InputChangedFn;

    // Simulate typing "j" then "js" before debounce expires.
    listener('j', suggest);
    listener('js', suggest);

    // Just under debounce threshold — nothing fired.
    vi.advanceTimersByTime(QUERY_DEBOUNCE_MS - 1);
    expect(search).not.toHaveBeenCalled();

    // Past the threshold — exactly one call.
    vi.advanceTimersByTime(QUERY_DEBOUNCE_MS);
    await vi.runAllTimersAsync();

    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith('js', { limit: 6 });
  });

  it('maps results to {content: id, description: title — url} suggestions', async () => {
    vi.mocked(search).mockResolvedValue({
      results: [
        { id: 'item-1', title: 'TypeScript', url: 'https://typescriptlang.org', score: 0.9, source: 'bookmark', canonicalUrl: 'https://typescriptlang.org', matchedFactors: [], factors: { semantic: 0, lex: 0.9, title_prefix: 0, source: 0, recency: 0, domain_boost: 0 } },
      ],
      trace: {} as never,
    });
    installOmnibox();

    const suggest = vi.fn();
    const listener = vi.mocked(browser.omnibox!.onInputChanged.addListener).mock.calls[0][0] as InputChangedFn;
    listener('ts', suggest);
    vi.advanceTimersByTime(QUERY_DEBOUNCE_MS + 1);
    await vi.runAllTimersAsync();

    expect(suggest).toHaveBeenCalledWith([
      { content: 'item-1', description: 'TypeScript — https://typescriptlang.org' },
    ]);
  });

  it('calls smartOpen when onInputEntered fires', async () => {
    vi.mocked(smartOpen).mockResolvedValue({ action: 'switched', tabId: 7 });
    installOmnibox();

    const listener = vi.mocked(browser.omnibox!.onInputEntered.addListener).mock.calls[0][0] as InputEnteredFn;
    listener('item-abc');
    // Use vi.waitFor so fake-timers don't block the assertion.
    await vi.waitFor(() => expect(smartOpen).toHaveBeenCalledWith('item-abc'));
  });

  it('discards stale in-flight results when a newer search supersedes them', async () => {
    // Two manual deferreds — we control when each search resolves.
    let resolveFirst!: (v: { results: unknown[]; trace: unknown }) => void;
    let resolveSecond!: (v: { results: unknown[]; trace: unknown }) => void;
    const firstResult = { results: [{ id: 'r1', title: 'Stale', url: 'https://stale.com', score: 1, source: 'bookmark', canonicalUrl: 'https://stale.com', matchedFactors: [], factors: { semantic: 0, lex: 0, title_prefix: 0, source: 0, recency: 0, domain_boost: 0 } }], trace: {} };
    const secondResult = { results: [{ id: 'r2', title: 'Fresh', url: 'https://fresh.com', score: 1, source: 'bookmark', canonicalUrl: 'https://fresh.com', matchedFactors: [], factors: { semantic: 0, lex: 0, title_prefix: 0, source: 0, recency: 0, domain_boost: 0 } }], trace: {} };
    const firstPromise = new Promise<typeof firstResult>((res) => { resolveFirst = res as typeof resolveFirst; });
    const secondPromise = new Promise<typeof secondResult>((res) => { resolveSecond = res as typeof resolveSecond; });

    vi.mocked(search)
      .mockReturnValueOnce(firstPromise as never)
      .mockReturnValueOnce(secondPromise as never);

    installOmnibox();
    const suggest = vi.fn();
    const listener = vi.mocked(browser.omnibox!.onInputChanged.addListener).mock.calls[0][0] as InputChangedFn;

    // First keystroke — debounce fires, search('j') in flight.
    listener('j', suggest);
    vi.advanceTimersByTime(QUERY_DEBOUNCE_MS + 1);

    // Second keystroke before first resolves — debounce fires, search('js') in flight.
    listener('js', suggest);
    vi.advanceTimersByTime(QUERY_DEBOUNCE_MS + 1);

    // Second (newer) resolves first.
    resolveSecond(secondResult);
    // First (stale) resolves after.
    resolveFirst(firstResult);

    await vi.runAllTimersAsync();

    // Only the second (fresh) result should reach suggest.
    expect(suggest).toHaveBeenCalledTimes(1);
    expect(suggest).toHaveBeenCalledWith([{ content: 'r2', description: 'Fresh — https://fresh.com' }]);
  });
});
