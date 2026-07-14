// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mountSnippets } from '../../../../../src/ui/options/sections/snippets.js';
import type { RpcMethodMap } from '../../../../../src/shared/rpc-protocol.js';

// Mock webextension-polyfill (imported by snippets.ts via platform/index.js)
vi.mock('../../../../../src/platform/index.js', () => ({
  browser: {
    permissions: {
      request: vi.fn().mockResolvedValue(true),
      contains: vi.fn().mockResolvedValue(true),
    },
  },
}));

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

async function flush(n = 10): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve();
}

type CrawlState = 'idle' | 'running' | 'paused' | 'cancelled';

function idleCrawl(state: CrawlState = 'idle') {
  return { state, total: 0, done: 0, failed: 0, cursor: null, startedAt: null };
}

function makeRpc({
  enabled = false,
  opportunistic = false,
  total = 5,
  unfetchable = 1,
  crawlState = 'idle' as CrawlState,
  enabledThrows = null as null | string,
  oppoThrows = null as null | string,
  crawlStartThrows = null as null | string,
} = {}): { rpc: RpcClient; calls: Array<[string, ...unknown[]]> } {
  const calls: Array<[string, ...unknown[]]> = [];
  const rpc = vi.fn(async (method: string, ...args: unknown[]) => {
    calls.push([method, ...args]);
    switch (method) {
      case 'snippet-get-status':
        return { enabled, opportunistic, total, unfetchable };
      case 'crawl-progress':
        return idleCrawl(crawlState);
      case 'snippet-set-enabled':
        if (enabledThrows) throw new Error(enabledThrows);
        return undefined;
      case 'snippet-set-opportunistic':
        if (oppoThrows) throw new Error(oppoThrows);
        return undefined;
      case 'crawl-start':
        if (crawlStartThrows) throw new Error(crawlStartThrows);
        return { total: 10 };
      case 'crawl-pause':
        return undefined;
      case 'crawl-cancel':
        return undefined;
      default:
        return undefined;
    }
  }) as unknown as RpcClient;
  return { rpc, calls };
}

describe('snippets section', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

  it('renders master toggle, opportunistic toggle, and crawl start button', async () => {
    const root = document.createElement('div');
    mountSnippets(root, makeRpc().rpc);
    await flush();

    expect(root.querySelector('[data-role="master"]')).toBeTruthy();
    expect(root.querySelector('[data-role="opportunistic"]')).toBeTruthy();
    expect(root.querySelector('[data-role="crawl-start"]')).toBeTruthy();
  });

  it('reflects snippet-get-status on load: enabled=true, opportunistic=true', async () => {
    const root = document.createElement('div');
    mountSnippets(root, makeRpc({ enabled: true, opportunistic: true }).rpc);
    await flush();

    const masterCb = root.querySelector<HTMLInputElement>('[data-role="master"]')!;
    const oppoCb = root.querySelector<HTMLInputElement>('[data-role="opportunistic"]')!;
    expect(masterCb.checked).toBe(true);
    expect(oppoCb.checked).toBe(true);
    expect(oppoCb.disabled).toBe(false);
  });

  it('opportunistic sub-toggle is disabled when master is off', async () => {
    const root = document.createElement('div');
    mountSnippets(root, makeRpc({ enabled: false, opportunistic: false }).rpc);
    await flush();

    const oppoCb = root.querySelector<HTMLInputElement>('[data-role="opportunistic"]')!;
    expect(oppoCb.disabled).toBe(true);
  });

  it('status readout shows total and unfetchable counts', async () => {
    const root = document.createElement('div');
    mountSnippets(root, makeRpc({ enabled: true, total: 42, unfetchable: 3 }).rpc);
    await flush();

    const status = root.querySelector('.snippets-status')!;
    expect(status.textContent).toContain('42');
    expect(status.textContent).toContain('3');
  });

  it('toggling master checkbox calls snippet-set-enabled with correct value', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc({ enabled: false });
    mountSnippets(root, rpc);
    await flush();

    const masterCb = root.querySelector<HTMLInputElement>('[data-role="master"]')!;
    masterCb.checked = true;
    masterCb.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();

    expect(calls).toContainEqual(['snippet-set-enabled', true]);
  });

  it('toggling opportunistic checkbox calls snippet-set-opportunistic', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc({ enabled: true, opportunistic: false });
    mountSnippets(root, rpc);
    await flush();

    const oppoCb = root.querySelector<HTMLInputElement>('[data-role="opportunistic"]')!;
    oppoCb.checked = true;
    oppoCb.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();

    expect(calls).toContainEqual(['snippet-set-opportunistic', true]);
  });

  it('reverts master toggle and shows error on permission-denied from RPC', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc({ enabled: false, enabledThrows: 'permission-denied' });
    mountSnippets(root, rpc);
    await flush();

    const masterCb = root.querySelector<HTMLInputElement>('[data-role="master"]')!;
    masterCb.checked = true;
    masterCb.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();

    expect(masterCb.checked).toBe(false); // reverted
    const errEl = root.querySelector<HTMLElement>('.snippets-error')!;
    expect(errEl.style.display).not.toBe('none');
    expect(errEl.textContent).toContain('permission');
  });

  it('reverts master toggle when browser.permissions.request is denied (no RPC called)', async () => {
    const { browser } = await import('../../../../../src/platform/index.js');
    vi.mocked(browser.permissions.request).mockResolvedValueOnce(false);

    const root = document.createElement('div');
    const { rpc, calls } = makeRpc({ enabled: false });
    mountSnippets(root, rpc);
    await flush();

    const masterCb = root.querySelector<HTMLInputElement>('[data-role="master"]')!;
    masterCb.checked = true;
    masterCb.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();

    expect(masterCb.checked).toBe(false); // reverted
    const errEl = root.querySelector<HTMLElement>('.snippets-error')!;
    expect(errEl.style.display).not.toBe('none');
    // RPC must NOT have been called (permission was denied before RPC)
    expect(calls.filter(([m]) => m === 'snippet-set-enabled')).toHaveLength(0);
  });

  it('start crawl button requests permission when not yet granted', async () => {
    const { browser } = await import('../../../../../src/platform/index.js');
    vi.mocked(browser.permissions.contains).mockResolvedValueOnce(false);
    vi.mocked(browser.permissions.request).mockResolvedValueOnce(true);

    const root = document.createElement('div');
    const { rpc, calls } = makeRpc({ enabled: true });
    mountSnippets(root, rpc);
    await flush();

    const startBtn = root.querySelector<HTMLButtonElement>('[data-role="crawl-start"]')!;
    startBtn.click();
    await flush();

    expect(vi.mocked(browser.permissions.request)).toHaveBeenCalled();
    expect(calls).toContainEqual(['crawl-start']);
  });

  it('shows crawl error when crawl-start throws no-all-urls', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc({ enabled: true, crawlStartThrows: 'no-all-urls' });
    mountSnippets(root, rpc);
    await flush();

    const startBtn = root.querySelector<HTMLButtonElement>('[data-role="crawl-start"]')!;
    startBtn.click();
    await flush();

    const errEl = root.querySelector<HTMLElement>('.snippets-error')!;
    expect(errEl.style.display).not.toBe('none');
    expect(errEl.textContent).toContain('permission');
  });

  it('poll updates progress every 2s while crawl is running', async () => {
    let pollCount = 0;
    const rpc = vi.fn(async (method: string) => {
      if (method === 'snippet-get-status') return { enabled: true, opportunistic: false, total: 0, unfetchable: 0 };
      if (method === 'crawl-progress') {
        if (pollCount === 0) {
          pollCount++;
          return idleCrawl('running');
        }
        return { state: 'running', total: 10, done: pollCount++, failed: 0, cursor: null, startedAt: null };
      }
      return undefined;
    }) as unknown as RpcClient;

    const root = document.createElement('div');
    mountSnippets(root, rpc);
    await flush();

    // Initial load starts poll because state=running
    await vi.advanceTimersByTimeAsync(2000);
    await flush();

    const text = root.querySelector<HTMLSpanElement>('.crawl-progress-text')!;
    expect(text.textContent).toContain('of 10 done');
  });

  it('poll stops when crawl transitions to idle', async () => {
    let callCount = 0;
    const rpc = vi.fn(async (method: string) => {
      if (method === 'snippet-get-status') return { enabled: true, opportunistic: false, total: 0, unfetchable: 0 };
      if (method === 'crawl-progress') {
        callCount++;
        // Return idle immediately so poll stops
        return idleCrawl(callCount <= 1 ? 'running' : 'idle');
      }
      return undefined;
    }) as unknown as RpcClient;

    const root = document.createElement('div');
    mountSnippets(root, rpc);
    await flush(); // initial load: call 1 → running → starts poll

    const beforeCount = callCount;
    await vi.advanceTimersByTimeAsync(2000); // poll call 2 → idle → stops poll
    await flush();
    const afterFirstTick = callCount;

    await vi.advanceTimersByTimeAsync(4000); // no more poll calls
    await flush();

    expect(callCount).toBe(afterFirstTick); // no further polls
    expect(callCount).toBe(beforeCount + 1); // exactly one poll tick
  });

  it('unmount removes container and stops polling interval', async () => {
    const root = document.createElement('div');
    const rpc = vi.fn(async (method: string) => {
      if (method === 'snippet-get-status') return { enabled: false, opportunistic: false, total: 0, unfetchable: 0 };
      if (method === 'crawl-progress') return idleCrawl('running');
      return undefined;
    }) as unknown as RpcClient;

    const { unmount } = mountSnippets(root, rpc);
    await flush();

    const callsBefore = (rpc as ReturnType<typeof vi.fn>).mock.calls.length;
    unmount();
    expect(root.children.length).toBe(0);

    await vi.advanceTimersByTimeAsync(6000);
    await flush();
    // No new poll calls after unmount
    expect((rpc as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsBefore);
  });

  it('start crawl button shows pause and cancel while running', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc({ enabled: true });
    mountSnippets(root, rpc);
    await flush();

    const startBtn = root.querySelector<HTMLButtonElement>('[data-role="crawl-start"]')!;
    const pauseBtn = root.querySelector<HTMLButtonElement>('[data-role="crawl-pause"]')!;
    // cancelBtn intentionally read to assert button presence
    expect(root.querySelector('[data-role="crawl-cancel"]')).toBeTruthy();

    // Before click
    expect(startBtn.style.display).not.toBe('none');
    expect(pauseBtn.style.display).toBe('none');

    // Simulate click — crawl-progress returns running after start
    let progressState: CrawlState = 'idle';
    const rpc2 = vi.fn(async (method: string) => {
      if (method === 'snippet-get-status') return { enabled: true, opportunistic: false, total: 0, unfetchable: 0 };
      if (method === 'crawl-progress') return idleCrawl(progressState);
      if (method === 'crawl-start') { progressState = 'running'; return { total: 5 }; }
      return undefined;
    }) as unknown as RpcClient;

    const root2 = document.createElement('div');
    mountSnippets(root2, rpc2);
    await flush();

    const start2 = root2.querySelector<HTMLButtonElement>('[data-role="crawl-start"]')!;
    const pause2 = root2.querySelector<HTMLButtonElement>('[data-role="crawl-pause"]')!;
    start2.click();
    await flush();

    expect(start2.style.display).toBe('none');
    expect(pause2.style.display).not.toBe('none');
  });
});
