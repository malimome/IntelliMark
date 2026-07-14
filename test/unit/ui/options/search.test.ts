// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mountSearch } from '../../../../src/ui/options/sections/search.js';
import type { RpcMethodMap } from '../../../../src/shared/rpc-protocol.js';

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

async function flush(n = 5): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve();
}

const DEFAULT_SETTINGS = { scoreFloor: 0.25, halflifeDays: 30, historyInZeroState: false };

function makeRpc(): { rpc: RpcClient; setCalls: Array<Partial<{ scoreFloor: number; halflifeDays: number; historyInZeroState: boolean }>> } {
  const setCalls: Array<Partial<{ scoreFloor: number; halflifeDays: number; historyInZeroState: boolean }>> = [];
  const rpc = vi.fn(async (method: string, ...args: unknown[]) => {
    if (method === 'search-settings-get') return { ...DEFAULT_SETTINGS };
    if (method === 'search-settings-set') {
      setCalls.push(args[0] as Partial<typeof DEFAULT_SETTINGS>);
      return undefined;
    }
    return undefined;
  }) as unknown as RpcClient;
  return { rpc, setCalls };
}

describe('search section', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('renders 2 range sliders and 1 checkbox', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc();
    mountSearch(root, rpc);
    await flush();
    expect(root.querySelectorAll('input[type="range"]').length).toBe(2);
    expect(root.querySelectorAll('input[type="checkbox"]').length).toBe(1);
  });

  it('sliders reflect loaded settings', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc();
    mountSearch(root, rpc);
    await flush();
    const sliders = root.querySelectorAll<HTMLInputElement>('input[type="range"]');
    expect(sliders[0].value).toBe('0.25');
    expect(sliders[1].value).toBe('30');
  });

  it('floor slider change calls search-settings-set with scoreFloor', async () => {
    const root = document.createElement('div');
    const { rpc, setCalls } = makeRpc();
    mountSearch(root, rpc);
    await flush();
    const [floorSlider] = root.querySelectorAll<HTMLInputElement>('input[type="range"]');
    floorSlider.value = '0.5';
    floorSlider.dispatchEvent(new Event('input', { bubbles: true }));
    vi.advanceTimersByTime(400);
    await flush();
    expect(setCalls).toContainEqual({ scoreFloor: 0.5 });
  });

  it('halflife slider change calls search-settings-set with halflifeDays', async () => {
    const root = document.createElement('div');
    const { rpc, setCalls } = makeRpc();
    mountSearch(root, rpc);
    await flush();
    const [, halflifeSlider] = root.querySelectorAll<HTMLInputElement>('input[type="range"]');
    halflifeSlider.value = '60';
    halflifeSlider.dispatchEvent(new Event('input', { bubbles: true }));
    vi.advanceTimersByTime(400);
    await flush();
    expect(setCalls).toContainEqual({ halflifeDays: 60 });
  });

  it('checkbox change calls search-settings-set with historyInZeroState', async () => {
    const root = document.createElement('div');
    const { rpc, setCalls } = makeRpc();
    mountSearch(root, rpc);
    await flush();
    const cb = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    cb.checked = true;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(setCalls).toContainEqual({ historyInZeroState: true });
  });

  it('unmount removes container', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc();
    const { unmount } = mountSearch(root, rpc);
    await flush();
    unmount();
    expect(root.children.length).toBe(0);
  });
});
