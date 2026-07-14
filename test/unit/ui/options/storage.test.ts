// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mountStorage } from '../../../../src/ui/options/sections/storage.js';
import type { RpcMethodMap } from '../../../../src/shared/rpc-protocol.js';

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

async function flush(n = 5): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve();
}

const DEFAULT_USAGE = {
  items: 10,
  vectors: 8,
  snippets: 0,
  totalBytes: 5 * 1024 * 1024,
  budgetBytes: 50 * 1024 * 1024,
};

function makeRpc(): { rpc: RpcClient; calls: Array<[string, ...unknown[]]> } {
  const calls: Array<[string, ...unknown[]]> = [];
  const rpc = vi.fn(async (method: string, ...args: unknown[]) => {
    calls.push([method, ...args]);
    if (method === 'storage-usage') return DEFAULT_USAGE;
    return undefined;
  }) as unknown as RpcClient;
  return { rpc, calls };
}

describe('storage section', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('renders 3 usage bars', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc();
    mountStorage(root, rpc);
    await flush();
    const bars = root.querySelectorAll('.usage-bar-row');
    expect(bars.length).toBe(3);
  });

  it('renders counts in bars', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc();
    mountStorage(root, rpc);
    await flush();
    expect(root.textContent).toMatch(/10/);
    expect(root.textContent).toMatch(/8/);
  });

  it('slider change triggers storage-set-budget after debounce', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc();
    mountStorage(root, rpc);
    await flush();

    const slider = root.querySelector<HTMLInputElement>('input[type="range"]')!;
    slider.value = '100';
    slider.dispatchEvent(new Event('input', { bubbles: true }));

    // Before debounce: no budget call yet
    expect(calls.filter(([m]) => m === 'storage-set-budget').length).toBe(0);

    // Advance timer past debounce
    vi.advanceTimersByTime(500);
    await flush();

    const budgetCalls = calls.filter(([m]) => m === 'storage-set-budget');
    expect(budgetCalls.length).toBe(1);
    expect(budgetCalls[0][1]).toBe(100 * 1024 * 1024);
  });

  it('clear button requires double click', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc();
    mountStorage(root, rpc);
    await flush();

    const btn = root.querySelector<HTMLButtonElement>('.btn-danger')!;

    // First click — should show confirm state
    btn.click();
    expect(btn.textContent).toMatch(/Confirm/);
    expect(calls.filter(([m]) => m === 'clear-all').length).toBe(0);

    // Second click — should call clear-all
    btn.click();
    await flush(10);
    expect(calls.filter(([m]) => m === 'clear-all').length).toBe(1);
  });

  it('unmount removes container', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc();
    const { unmount } = mountStorage(root, rpc);
    await flush();
    unmount();
    expect(root.children.length).toBe(0);
  });
});
