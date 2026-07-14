// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mountIntelligence } from '../../../../../src/ui/options/sections/intelligence.js';
import type { RpcMethodMap } from '../../../../../src/shared/rpc-protocol.js';

// Mock webextension-polyfill (imported by intelligence.ts via platform/index.js)
vi.mock('../../../../../src/platform/index.js', () => ({
  browser: {
    storage: {
      local: {
        get: vi.fn().mockResolvedValue({}),
        set: vi.fn().mockResolvedValue(undefined),
      },
    },
  },
}));

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

async function flush(n = 15): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve();
}

type RemoteConfigResult = RpcMethodMap['remote-config-get']['result'];

function makeRpc({
  flags = {} as Partial<Record<string, boolean>>,
  cfg = null as RemoteConfigResult,
} = {}): { rpc: RpcClient; calls: Array<[string, ...unknown[]]> } {
  const calls: Array<[string, ...unknown[]]> = [];
  const rpc = vi.fn(async (method: string, ...args: unknown[]) => {
    calls.push([method, ...args]);
    switch (method) {
      case 'feature-flag-get': {
        const flagName = args[0] as string;
        return flags[flagName] ?? false;
      }
      case 'feature-flag-set':
        return undefined;
      case 'remote-config-get':
        return cfg;
      default:
        return undefined;
    }
  }) as unknown as RpcClient;
  return { rpc, calls };
}

describe('intelligence section', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    // Reset storage mock to return no dismissed state by default
    const { browser } = await import('../../../../../src/platform/index.js');
    vi.mocked(browser.storage.local.get).mockResolvedValue({});
    vi.mocked(browser.storage.local.set).mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  // ── Case 1: All 4 checkboxes reflect stored flag values ────────────────────
  it('on mount, all 4 checkboxes reflect stored flag values', async () => {
    const root = document.createElement('div');
    mountIntelligence(root, makeRpc({
      flags: { REMOTE_MODEL: true, RERANK: false, AUTOTAG: true, TAB_DEDUP: false },
    }).rpc);
    await flush();

    expect(root.querySelector<HTMLInputElement>('[data-role="flag-REMOTE_MODEL"]')!.checked).toBe(true);
    expect(root.querySelector<HTMLInputElement>('[data-role="flag-RERANK"]')!.checked).toBe(false);
    expect(root.querySelector<HTMLInputElement>('[data-role="flag-AUTOTAG"]')!.checked).toBe(true);
    expect(root.querySelector<HTMLInputElement>('[data-role="flag-TAB_DEDUP"]')!.checked).toBe(false);
  });

  it('on mount, all 4 checkboxes are enabled after load', async () => {
    const root = document.createElement('div');
    mountIntelligence(root, makeRpc().rpc);
    await flush();

    const cbs = root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(cbs.length).toBe(4);
    for (const cb of cbs) {
      expect(cb.disabled).toBe(false);
    }
  });

  // ── Case 2: REMOTE_MODEL on, no API key → warning + RPC still called ───────
  it('toggling REMOTE_MODEL on with no API key shows warning; RPC still called', async () => {
    const { rpc, calls } = makeRpc({ flags: { REMOTE_MODEL: false }, cfg: null });
    const root = document.createElement('div');
    mountIntelligence(root, rpc);
    await flush();

    const cb = root.querySelector<HTMLInputElement>('[data-role="flag-REMOTE_MODEL"]')!;
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    await flush();

    expect(calls).toContainEqual(['feature-flag-set', 'REMOTE_MODEL', true]);
    const warning = root.querySelector<HTMLElement>('[data-role="warning-REMOTE_MODEL"]')!;
    expect(warning.style.display).not.toBe('none');
  });

  // ── Case 3: Toggling on with API key present → no warning ─────────────────
  it('toggling REMOTE_MODEL on with API key present shows no warning', async () => {
    const cfg: RemoteConfigResult = {
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      embedModel: 'text-embedding-3-small',
      chatModel: 'gpt-4o-mini',
      hasKey: true,
    };
    const { rpc } = makeRpc({ flags: { REMOTE_MODEL: false }, cfg });
    const root = document.createElement('div');
    mountIntelligence(root, rpc);
    await flush();

    const cb = root.querySelector<HTMLInputElement>('[data-role="flag-REMOTE_MODEL"]')!;
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    await flush();

    const warning = root.querySelector<HTMLElement>('[data-role="warning-REMOTE_MODEL"]')!;
    expect(warning.style.display).toBe('none');
  });

  // ── Case 4: Toggling off → no warning regardless of key ───────────────────
  it('toggling REMOTE_MODEL off shows no warning even with no API key', async () => {
    const { rpc } = makeRpc({ flags: { REMOTE_MODEL: true }, cfg: null });
    const root = document.createElement('div');
    mountIntelligence(root, rpc);
    await flush();

    const cb = root.querySelector<HTMLInputElement>('[data-role="flag-REMOTE_MODEL"]')!;
    const warning = root.querySelector<HTMLElement>('[data-role="warning-REMOTE_MODEL"]')!;

    // First ensure there's no warning initially (flag was ON and we just mounted)
    cb.checked = false;
    cb.dispatchEvent(new Event('change'));
    await flush();

    expect(warning.style.display).toBe('none');
  });

  // ── Case 5: Dismiss banner → hidden + storage key set ─────────────────────
  it('dismiss banner hides it and sets storage key', async () => {
    const { browser } = await import('../../../../../src/platform/index.js');
    const root = document.createElement('div');
    mountIntelligence(root, makeRpc().rpc);
    await flush();

    const banner = root.querySelector<HTMLElement>('[data-role="banner"]')!;
    const dismissBtn = root.querySelector<HTMLButtonElement>('[data-role="banner-dismiss"]')!;

    expect(banner.style.display).not.toBe('none');
    dismissBtn.click();
    await flush();

    expect(banner.style.display).toBe('none');
    expect(vi.mocked(browser.storage.local.set)).toHaveBeenCalledWith({ 'intel-banner-dismissed': true });
  });

  // ── Case 6: Second mount with dismissed=true → banner not shown ────────────
  it('banner not shown when dismissed=true in storage', async () => {
    const { browser } = await import('../../../../../src/platform/index.js');
    vi.mocked(browser.storage.local.get).mockResolvedValue({ 'intel-banner-dismissed': true });

    const root = document.createElement('div');
    mountIntelligence(root, makeRpc().rpc);
    await flush();

    const banner = root.querySelector<HTMLElement>('[data-role="banner"]')!;
    expect(banner.style.display).toBe('none');
  });

  // ── Additional: TAB_DEDUP has no warning (not remote-dependent) ─────────────
  it('toggling TAB_DEDUP on does not trigger warning even with no API key', async () => {
    const { rpc, calls } = makeRpc({ flags: { TAB_DEDUP: false }, cfg: null });
    const root = document.createElement('div');
    mountIntelligence(root, rpc);
    await flush();

    const cb = root.querySelector<HTMLInputElement>('[data-role="flag-TAB_DEDUP"]')!;
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    await flush();

    expect(calls).toContainEqual(['feature-flag-set', 'TAB_DEDUP', true]);
    // remote-config-get should NOT have been called for TAB_DEDUP
    expect(calls.some(([m]) => m === 'remote-config-get')).toBe(false);
    const warning = root.querySelector<HTMLElement>('[data-role="warning-TAB_DEDUP"]')!;
    expect(warning.style.display).toBe('none');
  });

  // ── Unmount removes DOM ────────────────────────────────────────────────────
  it('unmount removes the container from root', async () => {
    const root = document.createElement('div');
    const { unmount } = mountIntelligence(root, makeRpc().rpc);
    await flush();

    unmount();
    expect(root.querySelector('.intelligence-container')).toBeNull();
  });

  // ── RERANK and AUTOTAG also get warning on toggle-on with no key ───────────
  it('toggling RERANK on with no API key shows warning', async () => {
    const { rpc, calls } = makeRpc({ flags: { RERANK: false }, cfg: null });
    const root = document.createElement('div');
    mountIntelligence(root, rpc);
    await flush();

    const cb = root.querySelector<HTMLInputElement>('[data-role="flag-RERANK"]')!;
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    await flush();

    expect(calls).toContainEqual(['feature-flag-set', 'RERANK', true]);
    const warning = root.querySelector<HTMLElement>('[data-role="warning-RERANK"]')!;
    expect(warning.style.display).not.toBe('none');
  });

  it('toggling AUTOTAG on with no API key shows warning', async () => {
    const { rpc, calls } = makeRpc({ flags: { AUTOTAG: false }, cfg: null });
    const root = document.createElement('div');
    mountIntelligence(root, rpc);
    await flush();

    const cb = root.querySelector<HTMLInputElement>('[data-role="flag-AUTOTAG"]')!;
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    await flush();

    expect(calls).toContainEqual(['feature-flag-set', 'AUTOTAG', true]);
    const warning = root.querySelector<HTMLElement>('[data-role="warning-AUTOTAG"]')!;
    expect(warning.style.display).not.toBe('none');
  });

  // ── E3: RPC failure reverts checkbox and shows inline error ────────────────

  it('toggling REMOTE_MODEL: RPC failure reverts checkbox and shows inline error', async () => {
    const root = document.createElement('div');
    const rpc = vi.fn(async (method: string) => {
      if (method === 'feature-flag-get') return false;
      if (method === 'feature-flag-set') throw new Error('RPC failed');
      return undefined;
    }) as unknown as RpcClient;
    mountIntelligence(root, rpc);
    await flush();

    const cb = root.querySelector<HTMLInputElement>('[data-role="flag-REMOTE_MODEL"]')!;
    expect(cb.checked).toBe(false);

    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    await flush();

    expect(cb.checked).toBe(false);
    const errorEl = root.querySelector<HTMLElement>('[data-role="flag-error"]');
    expect(errorEl?.textContent).toMatch(/Failed/i);
  });

  it('toggling TAB_DEDUP: RPC failure reverts checkbox and shows inline error', async () => {
    const root = document.createElement('div');
    const rpc = vi.fn(async (method: string) => {
      if (method === 'feature-flag-get') return false;
      if (method === 'feature-flag-set') throw new Error('network error');
      return undefined;
    }) as unknown as RpcClient;
    mountIntelligence(root, rpc);
    await flush();

    const cb = root.querySelector<HTMLInputElement>('[data-role="flag-TAB_DEDUP"]')!;
    expect(cb.checked).toBe(false);

    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    await flush();

    expect(cb.checked).toBe(false);
    const errorEl = root.querySelector<HTMLElement>('[data-role="flag-error"]');
    expect(errorEl?.textContent).toMatch(/Failed/i);
  });
});
