// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { mountSources } from '../../../../src/ui/options/sections/sources.js';
import type { RpcMethodMap } from '../../../../src/shared/rpc-protocol.js';

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

/** Flush pending microtasks */
async function flush(n = 5): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve();
}

function makeRpc(sourcesState = { bookmark: true, history: true, tab: true }): {
  rpc: RpcClient;
  toggleCalls: Array<[string, boolean]>;
} {
  const toggleCalls: Array<[string, boolean]> = [];
  const rpc = vi.fn(async (method: string, ...args: unknown[]) => {
    if (method === 'sources-get') return sourcesState;
    if (method === 'sources-toggle') {
      toggleCalls.push([args[0] as string, args[1] as boolean]);
      return undefined;
    }
    return undefined;
  }) as unknown as RpcClient;
  return { rpc, toggleCalls };
}

describe('sources section', () => {
  it('renders 3 checkboxes', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc();
    mountSources(root, rpc);
    await flush();
    const checkboxes = root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(checkboxes.length).toBe(3);
  });

  it('checkboxes reflect sources-get state', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc({ bookmark: true, history: false, tab: true });
    mountSources(root, rpc);
    await flush();
    const checkboxes = root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    const histCb = Array.from(checkboxes).find((cb) => cb.dataset.source === 'history');
    expect(histCb?.checked).toBe(false);
  });

  it('toggling a checkbox calls sources-toggle', async () => {
    const root = document.createElement('div');
    const { rpc, toggleCalls } = makeRpc();
    mountSources(root, rpc);
    await flush();
    const bookmarkCb = root.querySelector<HTMLInputElement>('input[data-source="bookmark"]')!;
    bookmarkCb.checked = false;
    bookmarkCb.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(toggleCalls).toEqual(expect.arrayContaining([['bookmark', false]]));
  });

  it('unmount removes the container', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc();
    const { unmount } = mountSources(root, rpc);
    await flush();
    expect(root.children.length).toBeGreaterThan(0);
    unmount();
    expect(root.children.length).toBe(0);
  });
});
