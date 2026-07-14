// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mountIndexing } from '../../../../src/ui/onboarding/steps/indexing.js';
import type { StepDeps, RpcClient } from '../../../../src/ui/onboarding/steps/types.js';

/** Flush the microtask queue several times to resolve chained promises. */
async function flush(n = 5): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve();
}

function makeRpc(overrides: Partial<Record<string, (...a: unknown[]) => unknown>> = {}): RpcClient {
  return vi.fn(async (method: string, ...args: unknown[]) => {
    if (overrides[method]) return overrides[method]!(...args);
    if (method === 'wizard-bookmark-count') return 0;
    if (method === 'wizard-start-index') return { enqueued: 0 };
    if (method === 'top-domains') return [];
    return undefined;
  }) as unknown as RpcClient;
}

function makeDeps(rpc: RpcClient, overrides: Partial<StepDeps> = {}): { deps: StepDeps; onNext: ReturnType<typeof vi.fn>; onSkip: ReturnType<typeof vi.fn> } {
  const onNext = vi.fn();
  const onSkip = vi.fn(() => onNext());
  const deps: StepDeps = { rpc, onNext, onSkip, ...overrides };
  return { deps, onNext, onSkip };
}

describe('indexing step', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows ~2s estimate when bookmark count is 40', async () => {
    const rpc = makeRpc({ 'wizard-bookmark-count': async () => 40 });
    const root = document.createElement('div');
    const { deps } = makeDeps(rpc);
    mountIndexing(root, deps);

    await flush();
    // ceil(40/8 * 0.4) = ceil(2) = 2
    expect(root.textContent).toMatch(/~2s/);
  });

  it('shows no estimate text when count is zero', async () => {
    const rpc = makeRpc({ 'wizard-bookmark-count': async () => 0 });
    const root = document.createElement('div');
    const { deps } = makeDeps(rpc);
    mountIndexing(root, deps);

    await flush();
    expect(root.textContent).not.toMatch(/~\d+s/);
    expect(root.textContent).toMatch(/Ready to index/);
  });

  it('Start button triggers wizard-start-index and polling begins', async () => {
    const rpc = makeRpc({ 'wizard-bookmark-count': async () => 8, 'top-domains': async () => ['example.com'] });
    const root = document.createElement('div');
    const { deps } = makeDeps(rpc);
    mountIndexing(root, deps);

    await flush();

    const startBtn = root.querySelector<HTMLButtonElement>('#indexing-start')!;
    startBtn.click();
    await flush();

    expect(vi.mocked(rpc)).toHaveBeenCalledWith('wizard-start-index');
  });

  it('Skip button calls onSkip and onNext, no polling started', async () => {
    const rpc = makeRpc({ 'wizard-bookmark-count': async () => 8 });
    const root = document.createElement('div');
    const { deps, onSkip, onNext } = makeDeps(rpc);
    mountIndexing(root, deps);

    await flush();

    const skipBtn = root.querySelector<HTMLButtonElement>('#indexing-skip')!;
    skipBtn.click();

    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);

    // Advance timers — no polling calls should happen
    const callsBefore = vi.mocked(rpc).mock.calls.filter(([m]) => m === 'top-domains').length;
    await vi.advanceTimersByTimeAsync(5000);
    const callsAfter = vi.mocked(rpc).mock.calls.filter(([m]) => m === 'top-domains').length;
    expect(callsAfter).toBe(callsBefore);
  });

  it('unmount clears the polling interval', async () => {
    const rpc = makeRpc({ 'wizard-bookmark-count': async () => 8 });
    const root = document.createElement('div');
    const { deps } = makeDeps(rpc);
    const { unmount } = mountIndexing(root, deps);

    await flush();

    const startBtn = root.querySelector<HTMLButtonElement>('#indexing-start')!;
    startBtn.click();
    await flush();

    unmount();
    const callsBefore = vi.mocked(rpc).mock.calls.filter(([m]) => m === 'top-domains').length;
    await vi.advanceTimersByTimeAsync(10000);
    const callsAfter = vi.mocked(rpc).mock.calls.filter(([m]) => m === 'top-domains').length;
    expect(callsAfter).toBe(callsBefore);
  });

  it('renders fallback UI with Retry and Skip when wizard-bookmark-count rejects', async () => {
    const rpc = makeRpc({ 'wizard-bookmark-count': async () => { throw new Error('rpc error'); } });
    const root = document.createElement('div');
    const { deps } = makeDeps(rpc);
    mountIndexing(root, deps);

    await flush();

    expect(root.querySelector('#indexing-retry')).not.toBeNull();
    expect(root.querySelector('#indexing-skip-error')).not.toBeNull();
  });

  it('Retry in fallback re-fetches and renders normal UI on success', async () => {
    let calls = 0;
    const rpc = makeRpc({
      'wizard-bookmark-count': async () => {
        calls++;
        if (calls === 1) throw new Error('first call fails');
        return 8;
      },
    });
    const root = document.createElement('div');
    const { deps } = makeDeps(rpc);
    mountIndexing(root, deps);

    await flush();

    // Fallback rendered
    expect(root.querySelector('#indexing-retry')).not.toBeNull();

    // Click Retry
    root.querySelector<HTMLButtonElement>('#indexing-retry')!.click();
    await flush();

    // Normal UI should now be visible
    expect(root.querySelector('#indexing-start')).not.toBeNull();
    expect(root.querySelector('#indexing-skip')).not.toBeNull();
    expect(root.querySelector('#indexing-retry')).toBeNull();
  });

  it('Skip in fallback calls onSkip or onNext', async () => {
    const rpc = makeRpc({ 'wizard-bookmark-count': async () => { throw new Error('fail'); } });
    const root = document.createElement('div');
    const { deps, onNext, onSkip } = makeDeps(rpc);
    mountIndexing(root, deps);

    await flush();

    root.querySelector<HTMLButtonElement>('#indexing-skip-error')!.click();

    // onSkip is defined in makeDeps, so it should be called
    expect(onSkip).toHaveBeenCalledTimes(1);
    // onSkip in makeDeps calls onNext
    expect(onNext).toHaveBeenCalledTimes(1);
  });
});
