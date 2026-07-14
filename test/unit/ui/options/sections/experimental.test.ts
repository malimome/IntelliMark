// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mountExperimental } from '../../../../../src/ui/options/sections/experimental.js';
import type { RpcMethodMap } from '../../../../../src/shared/rpc-protocol.js';

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

async function flush(n = 10): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve();
}

function makeRpc({
  enabled = false,
  setThrows = false,
} = {}): { rpc: RpcClient; calls: Array<[string, ...unknown[]]> } {
  const calls: Array<[string, ...unknown[]]> = [];
  const rpc = vi.fn(async (method: string, ...args: unknown[]) => {
    calls.push([method, ...args]);
    switch (method) {
      case 'sidebar-get-enabled':
        return enabled;
      case 'sidebar-set-enabled':
        if (setThrows) throw new Error('rpc-error');
        return undefined;
      default:
        return undefined;
    }
  }) as unknown as RpcClient;
  return { rpc, calls };
}

describe('experimental section', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

  it('renders sidebar toggle checkbox', async () => {
    const root = document.createElement('div');
    mountExperimental(root, makeRpc().rpc);
    await flush();

    expect(root.querySelector('[data-role="sidebar-enabled"]')).toBeTruthy();
  });

  it('reflects sidebar-get-enabled=false on load', async () => {
    const root = document.createElement('div');
    mountExperimental(root, makeRpc({ enabled: false }).rpc);
    await flush();

    const cb = root.querySelector<HTMLInputElement>('[data-role="sidebar-enabled"]')!;
    expect(cb.checked).toBe(false);
    expect(cb.disabled).toBe(false);
  });

  it('reflects sidebar-get-enabled=true on load', async () => {
    const root = document.createElement('div');
    mountExperimental(root, makeRpc({ enabled: true }).rpc);
    await flush();

    const cb = root.querySelector<HTMLInputElement>('[data-role="sidebar-enabled"]')!;
    expect(cb.checked).toBe(true);
  });

  it('calls sidebar-set-enabled with true when toggled on', async () => {
    const { rpc, calls } = makeRpc({ enabled: false });
    const root = document.createElement('div');
    mountExperimental(root, rpc);
    await flush();

    const cb = root.querySelector<HTMLInputElement>('[data-role="sidebar-enabled"]')!;
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    await flush();

    expect(calls).toContainEqual(['sidebar-set-enabled', true]);
  });

  it('calls sidebar-set-enabled with false when toggled off', async () => {
    const { rpc, calls } = makeRpc({ enabled: true });
    const root = document.createElement('div');
    mountExperimental(root, rpc);
    await flush();

    const cb = root.querySelector<HTMLInputElement>('[data-role="sidebar-enabled"]')!;
    cb.checked = false;
    cb.dispatchEvent(new Event('change'));
    await flush();

    expect(calls).toContainEqual(['sidebar-set-enabled', false]);
  });

  it('reverts toggle when RPC throws', async () => {
    const { rpc } = makeRpc({ enabled: false, setThrows: true });
    const root = document.createElement('div');
    mountExperimental(root, rpc);
    await flush();

    const cb = root.querySelector<HTMLInputElement>('[data-role="sidebar-enabled"]')!;
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    await flush();

    expect(cb.checked).toBe(false);
  });

  it('shows note text about 5-second dwell', async () => {
    const root = document.createElement('div');
    mountExperimental(root, makeRpc().rpc);
    await flush();

    const note = root.querySelector('.experimental-note');
    expect(note?.textContent).toContain('5 seconds');
  });

  it('unmount removes DOM and aborts listeners', async () => {
    const root = document.createElement('div');
    const { unmount } = mountExperimental(root, makeRpc().rpc);
    await flush();

    unmount();
    expect(root.querySelector('.experimental-container')).toBeNull();
  });
});
