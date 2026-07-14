// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { installDedupBanner } from '../../../../src/ui/popup/dedup-banner.js';
import type { Cluster } from '../../../../src/query/tab-dedup.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeCluster(repId: string, members: Array<{ itemId: string; tabId: number; title: string; url: string }>): Cluster {
  return {
    representativeId: repId,
    members,
    avgSimilarity: 0.95,
  };
}

function makeContainer(): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  return el;
}

function flush(n = 10): Promise<void> {
  return Array.from({ length: n }).reduce<Promise<void>>(
    (p) => p.then(() => new Promise<void>((r) => setTimeout(r, 0))),
    Promise.resolve(),
  );
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('installDedupBanner', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  // ── 1. Zero clusters → banner hidden ──────────────────────────────────────

  it('1. zero clusters → banner hidden', async () => {
    const container = makeContainer();
    const banner = installDedupBanner({
      onDetect: async () => [],
      onClose: vi.fn(),
      container,
    });

    await banner.refresh();

    const root = container.querySelector<HTMLElement>('.dedup-banner');
    expect(root).not.toBeNull();
    expect(root!.hidden).toBe(true);
  });

  // ── 2. One cluster of 2 → summary text + Review button ───────────────────

  it('2. one cluster of 2 → shows summary and Review button', async () => {
    const cluster = makeCluster('item-a', [
      { itemId: 'item-a', tabId: 1, title: 'Page A', url: 'https://a.com' },
      { itemId: 'item-b', tabId: 2, title: 'Page B', url: 'https://b.com' },
    ]);

    const container = makeContainer();
    const banner = installDedupBanner({
      onDetect: async () => [cluster],
      onClose: vi.fn(),
      container,
    });

    await banner.refresh();

    const root = container.querySelector<HTMLElement>('.dedup-banner');
    expect(root!.hidden).toBe(false);

    const text = root!.querySelector('.dedup-banner__text')!;
    expect(text.textContent).toBe('1 duplicate tab group found (1 tab)');

    const reviewBtn = root!.querySelector<HTMLButtonElement>('.dedup-banner__review-btn');
    expect(reviewBtn).not.toBeNull();
  });

  // ── 3. Review expands → representative checkbox disabled+unchecked ────────

  it('3. clicking Review shows panel; representative checkbox is disabled+unchecked', async () => {
    const cluster = makeCluster('item-a', [
      { itemId: 'item-a', tabId: 1, title: 'Page A (keep)', url: 'https://a.com' },
      { itemId: 'item-b', tabId: 2, title: 'Page B', url: 'https://b.com' },
    ]);

    const container = makeContainer();
    const banner = installDedupBanner({
      onDetect: async () => [cluster],
      onClose: vi.fn(),
      container,
    });

    await banner.refresh();

    const reviewBtn = container.querySelector<HTMLButtonElement>('.dedup-banner__review-btn')!;
    reviewBtn.click();

    const checkboxes = Array.from(
      container.querySelectorAll<HTMLInputElement>('.dedup-banner__cb'),
    );
    expect(checkboxes).toHaveLength(2);

    // First member is the representative (item-a, tabId=1)
    const repCb = checkboxes.find(cb => cb.dataset['tabId'] === '1')!;
    expect(repCb.disabled).toBe(true);
    expect(repCb.checked).toBe(false);

    // Non-representative should be checked by default
    const nonRepCb = checkboxes.find(cb => cb.dataset['tabId'] === '2')!;
    expect(nonRepCb.disabled).toBe(false);
    expect(nonRepCb.checked).toBe(true);
  });

  // ── 4. Close selected + confirm → calls onClose with correct ids + refresh ─

  it('4. Close selected + confirm → calls onClose with expected ids then refreshes', async () => {
    let detectCalls = 0;
    const cluster = makeCluster('item-a', [
      { itemId: 'item-a', tabId: 10, title: 'Page A', url: 'https://a.com' },
      { itemId: 'item-b', tabId: 20, title: 'Page B', url: 'https://b.com' },
      { itemId: 'item-c', tabId: 30, title: 'Page C', url: 'https://c.com' },
    ]);

    const onClose = vi.fn(async () => ({ closed: 2 }));
    const container = makeContainer();

    const banner = installDedupBanner({
      onDetect: async () => {
        detectCalls++;
        // Return empty after first call (simulating tabs closed).
        return detectCalls === 1 ? [cluster] : [];
      },
      onClose,
      container,
    });

    await banner.refresh();
    expect(detectCalls).toBe(1);

    // Expand review panel.
    container.querySelector<HTMLButtonElement>('.dedup-banner__review-btn')!.click();

    // Stub window.confirm to return true.
    const confirmSpy = vi.fn().mockReturnValue(true);
    window.confirm = confirmSpy;

    // Click "Close selected".
    const closeBtn = container.querySelector<HTMLButtonElement>('.dedup-banner__close-btn')!;
    closeBtn.click();

    await flush();

    expect(confirmSpy).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    // Only non-representative tabs (tabId 20, 30) should be in the list.
    const calledWith = (onClose.mock.calls[0] as unknown as [number[]])[0];
    expect(calledWith).toHaveLength(2);
    expect(calledWith).toContain(20);
    expect(calledWith).toContain(30);
    expect(calledWith).not.toContain(10);

    // After refresh (detectCalls=2 → empty), banner should be hidden.
    await flush();
    const root = container.querySelector<HTMLElement>('.dedup-banner')!;
    expect(root.hidden).toBe(true);
  });

  // ── 5. Close selected + cancel confirm → does NOT call onClose ────────────

  it('5. Close selected + cancel confirm → does NOT call onClose', async () => {
    const cluster = makeCluster('item-a', [
      { itemId: 'item-a', tabId: 1, title: 'Page A', url: 'https://a.com' },
      { itemId: 'item-b', tabId: 2, title: 'Page B', url: 'https://b.com' },
    ]);

    const onClose = vi.fn(async () => ({ closed: 0 }));
    const container = makeContainer();

    const banner = installDedupBanner({
      onDetect: async () => [cluster],
      onClose,
      container,
    });

    await banner.refresh();

    container.querySelector<HTMLButtonElement>('.dedup-banner__review-btn')!.click();

    const confirmSpy = vi.fn().mockReturnValue(false);
    window.confirm = confirmSpy;

    container.querySelector<HTMLButtonElement>('.dedup-banner__close-btn')!.click();

    await flush();

    expect(confirmSpy).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });

  // ── 6. refresh() re-fetches and re-renders ────────────────────────────────

  it('6. refresh() re-fetches and updates render', async () => {
    let call = 0;
    const clusterFirst = makeCluster('item-a', [
      { itemId: 'item-a', tabId: 1, title: 'A', url: 'https://a.com' },
      { itemId: 'item-b', tabId: 2, title: 'B', url: 'https://b.com' },
    ]);
    const clusterSecond = makeCluster('item-x', [
      { itemId: 'item-x', tabId: 3, title: 'X', url: 'https://x.com' },
      { itemId: 'item-y', tabId: 4, title: 'Y', url: 'https://y.com' },
      { itemId: 'item-z', tabId: 5, title: 'Z', url: 'https://z.com' },
    ]);

    const container = makeContainer();
    const banner = installDedupBanner({
      onDetect: async () => {
        call++;
        if (call === 1) return [clusterFirst];
        return [clusterFirst, clusterSecond];
      },
      onClose: vi.fn(),
      container,
    });

    await banner.refresh();
    expect(call).toBe(1);
    let text = container.querySelector('.dedup-banner__text')!.textContent;
    expect(text).toBe('1 duplicate tab group found (1 tab)');

    await banner.refresh();
    expect(call).toBe(2);
    text = container.querySelector('.dedup-banner__text')!.textContent;
    // 2 groups, 1 + 2 = 3 closable tabs
    expect(text).toBe('2 duplicate tab groups found (3 tabs)');
  });
});
