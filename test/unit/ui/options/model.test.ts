// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../src/platform/index.js', () => ({
  browser: {
    storage: {
      local: {
        get: vi.fn().mockResolvedValue({}),
        set: vi.fn().mockResolvedValue(undefined),
      },
    },
  },
}));
import { mountModel } from '../../../../src/ui/options/sections/model.js';
import { KEY_PLACEHOLDER } from '../../../../src/storage/settings-secret.js';
import type { RpcMethodMap } from '../../../../src/shared/rpc-protocol.js';
import { PROVIDER_PRESETS } from '../../../../src/models/remote.js';

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

async function flush(n = 15): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve();
}

type RemoteConfigResult = RpcMethodMap['remote-config-get']['result'];

function makeRpc({
  cfg = null as RemoteConfigResult,
  remoteEnabled = false,
  testResult = { ok: true, latencyMs: 123 } as { ok: boolean; latencyMs: number; error?: string },
  testThrows = null as null | string,
}: {
  cfg?: RemoteConfigResult;
  remoteEnabled?: boolean;
  testResult?: { ok: boolean; latencyMs: number; error?: string };
  testThrows?: null | string;
} = {}): { rpc: RpcClient; calls: Array<[string, ...unknown[]]> } {
  const calls: Array<[string, ...unknown[]]> = [];
  const rpc = vi.fn(async (method: string, ...args: unknown[]) => {
    calls.push([method, ...args]);
    switch (method) {
      case 'remote-config-get': return cfg;
      case 'feature-flag-get': return remoteEnabled;
      case 'feature-flag-set': return undefined;
      case 'remote-config-set': return undefined;
      case 'remote-key-set': return undefined;
      case 'remote-key-clear': return undefined;
      case 'remote-test-connection':
        if (testThrows) throw new Error(testThrows);
        return testResult;
      default: return undefined;
    }
  }) as unknown as RpcClient;
  return { rpc, calls };
}

describe('model section', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

  // ── Legacy local-model display ─────────────────────────────────────────────

  it('renders "Local" badge', () => {
    const root = document.createElement('div');
    mountModel(root, makeRpc().rpc);
    expect(root.textContent).toMatch(/Local/);
  });

  it('renders MODEL_ID (unset in test env)', () => {
    const root = document.createElement('div');
    mountModel(root, makeRpc().rpc);
    expect(root.textContent).toMatch(/unset/);
  });

  it('renders "Runs on your device" text', () => {
    const root = document.createElement('div');
    mountModel(root, makeRpc().rpc);
    expect(root.textContent).toMatch(/Runs on your device/);
  });

  it('unmount removes all elements', () => {
    const root = document.createElement('div');
    const { unmount } = mountModel(root, makeRpc().rpc);
    expect(root.children.length).toBeGreaterThan(0);
    unmount();
    expect(root.children.length).toBe(0);
  });

  // ── T5 new tests ──────────────────────────────────────────────────────────

  it('renders with no config: provider defaults to openai, form empty, remote toggle off', async () => {
    const root = document.createElement('div');
    mountModel(root, makeRpc({ cfg: null, remoteEnabled: false }).rpc);
    await flush();

    const sel = root.querySelector<HTMLSelectElement>('[data-role="provider"]')!;
    const baseUrl = root.querySelector<HTMLInputElement>('[data-role="baseUrl"]')!;
    const enableCb = root.querySelector<HTMLInputElement>('[data-role="remote-enable"]')!;

    expect(sel.value).toBe('openai');
    expect(baseUrl.value).toBe('');
    expect(enableCb.checked).toBe(false);
    expect(enableCb.disabled).toBe(false);
  });

  it('on provider change, empty fields prefill from preset', async () => {
    const root = document.createElement('div');
    mountModel(root, makeRpc({ cfg: null }).rpc);
    await flush();

    const sel = root.querySelector<HTMLSelectElement>('[data-role="provider"]')!;
    const baseUrl = root.querySelector<HTMLInputElement>('[data-role="baseUrl"]')!;
    const embedModel = root.querySelector<HTMLInputElement>('[data-role="embedModel"]')!;
    const chatModel = root.querySelector<HTMLInputElement>('[data-role="chatModel"]')!;

    sel.value = 'ollama';
    sel.dispatchEvent(new Event('change', { bubbles: true }));

    expect(baseUrl.value).toBe(PROVIDER_PRESETS.ollama.baseUrl);
    expect(embedModel.value).toBe(PROVIDER_PRESETS.ollama.embedModel);
    expect(chatModel.value).toBe(PROVIDER_PRESETS.ollama.chatModel);
  });

  it('non-empty fields are NOT overwritten on provider change', async () => {
    const root = document.createElement('div');
    mountModel(root, makeRpc({ cfg: null }).rpc);
    await flush();

    const sel = root.querySelector<HTMLSelectElement>('[data-role="provider"]')!;
    const baseUrl = root.querySelector<HTMLInputElement>('[data-role="baseUrl"]')!;
    const embedModel = root.querySelector<HTMLInputElement>('[data-role="embedModel"]')!;

    baseUrl.value = 'https://my-custom-endpoint.com/v1';
    embedModel.value = 'my-custom-embed-model';

    sel.value = 'ollama';
    sel.dispatchEvent(new Event('change', { bubbles: true }));

    expect(baseUrl.value).toBe('https://my-custom-endpoint.com/v1');
    expect(embedModel.value).toBe('my-custom-embed-model');
    // chatModel was empty → gets prefilled
    const chatModel = root.querySelector<HTMLInputElement>('[data-role="chatModel"]')!;
    expect(chatModel.value).toBe(PROVIDER_PRESETS.ollama.chatModel);
  });

  it('reveal button toggles API key input type between password and text', async () => {
    const root = document.createElement('div');
    mountModel(root, makeRpc({ remoteEnabled: true }).rpc);
    await flush();

    const apiKeyInput = root.querySelector<HTMLInputElement>('[data-role="apiKey"]')!;
    const revealBtn = root.querySelector<HTMLButtonElement>('[data-role="reveal"]')!;

    expect(apiKeyInput.type).toBe('password');
    revealBtn.click();
    expect(apiKeyInput.type).toBe('text');
    revealBtn.click();
    expect(apiKeyInput.type).toBe('password');
  });

  it('save button calls remote-config-set; calls remote-key-set only when key input non-empty', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc({ remoteEnabled: true });
    mountModel(root, rpc);
    await flush();

    const baseUrl = root.querySelector<HTMLInputElement>('[data-role="baseUrl"]')!;
    const embedModel = root.querySelector<HTMLInputElement>('[data-role="embedModel"]')!;
    const chatModel = root.querySelector<HTMLInputElement>('[data-role="chatModel"]')!;
    const apiKeyInput = root.querySelector<HTMLInputElement>('[data-role="apiKey"]')!;
    const saveBtn = root.querySelector<HTMLButtonElement>('[data-role="save"]')!;

    baseUrl.value = 'https://api.openai.com/v1';
    embedModel.value = 'text-embedding-3-small';
    chatModel.value = 'gpt-4o-mini';
    apiKeyInput.value = 'sk-test-key-123';

    saveBtn.click();
    await flush();

    expect(calls.some(([m]) => m === 'remote-config-set')).toBe(true);
    expect(calls.some(([m]) => m === 'remote-key-set')).toBe(true);
    // Key input is cleared after save
    expect(apiKeyInput.value).toBe('');
    expect(apiKeyInput.placeholder).toBe('••••••••');
  });

  it('save button does NOT call remote-key-set when key input is empty', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc({ remoteEnabled: true });
    mountModel(root, rpc);
    await flush();

    const baseUrl = root.querySelector<HTMLInputElement>('[data-role="baseUrl"]')!;
    const saveBtn = root.querySelector<HTMLButtonElement>('[data-role="save"]')!;

    baseUrl.value = 'https://api.openai.com/v1';
    // apiKeyInput left empty
    saveBtn.click();
    await flush();

    expect(calls.some(([m]) => m === 'remote-config-set')).toBe(true);
    expect(calls.some(([m]) => m === 'remote-key-set')).toBe(false);
  });

  it('test connection button issues remote-test-connection and renders "OK Nms" on success', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc({
      cfg: { provider: 'openai', baseUrl: 'https://api.openai.com/v1', embedModel: 'text-embedding-3-small', chatModel: 'gpt-4o-mini', hasKey: true },
      remoteEnabled: true,
      testResult: { ok: true, latencyMs: 123 },
    });
    mountModel(root, rpc);
    await flush();

    const testBtn = root.querySelector<HTMLButtonElement>('[data-role="test"]')!;
    expect(testBtn.disabled).toBe(false);

    testBtn.click();
    await flush();

    expect(calls.some(([m]) => m === 'remote-test-connection')).toBe(true);
    const resultEl = root.querySelector('[data-role="test-result"]')!;
    expect(resultEl.textContent).toContain('OK');
    expect(resultEl.textContent).toContain('123');
    expect((resultEl as HTMLElement).style.color).toBe('green');
  });

  it('test connection renders "Failed: ..." on error result', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc({
      cfg: { provider: 'openai', baseUrl: 'https://api.openai.com/v1', embedModel: 'text-embedding-3-small', chatModel: 'gpt-4o-mini', hasKey: true },
      remoteEnabled: true,
      testResult: { ok: false, latencyMs: 0, error: 'HTTP 401' },
    });
    mountModel(root, rpc);
    await flush();

    const testBtn = root.querySelector<HTMLButtonElement>('[data-role="test"]')!;
    testBtn.click();
    await flush();

    const resultEl = root.querySelector('[data-role="test-result"]')!;
    expect(resultEl.textContent).toMatch(/Failed/);
    expect(resultEl.textContent).toContain('HTTP 401');
    expect((resultEl as HTMLElement).style.color).toBe('red');
  });

  it('test connection renders "Failed: ..." when RPC throws', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc({
      cfg: { provider: 'openai', baseUrl: 'https://api.openai.com/v1', embedModel: 'text-embedding-3-small', chatModel: 'gpt-4o-mini', hasKey: true },
      remoteEnabled: true,
      testThrows: 'network error',
    });
    mountModel(root, rpc);
    await flush();

    const testBtn = root.querySelector<HTMLButtonElement>('[data-role="test"]')!;
    testBtn.click();
    await flush();

    const resultEl = root.querySelector('[data-role="test-result"]')!;
    expect(resultEl.textContent).toMatch(/Failed/);
    expect(resultEl.textContent).toContain('network error');
  });

  it('test result clears after 5 seconds', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc({
      cfg: { provider: 'openai', baseUrl: 'https://api.openai.com/v1', embedModel: 'e', chatModel: 'c', hasKey: true },
      remoteEnabled: true,
    });
    mountModel(root, rpc);
    await flush();

    const testBtn = root.querySelector<HTMLButtonElement>('[data-role="test"]')!;
    testBtn.click();
    await flush();

    const resultEl = root.querySelector('[data-role="test-result"]')!;
    expect(resultEl.textContent).not.toBe('');

    await vi.advanceTimersByTimeAsync(5000);
    await flush();
    expect(resultEl.textContent).toBe('');
  });

  it('enable-remote toggle issues feature-flag-set(REMOTE_MODEL, true) and enables form', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc({ remoteEnabled: false });
    mountModel(root, rpc);
    await flush();

    const enableCb = root.querySelector<HTMLInputElement>('[data-role="remote-enable"]')!;
    const saveBtn = root.querySelector<HTMLButtonElement>('[data-role="save"]')!;

    expect(saveBtn.disabled).toBe(true);

    enableCb.checked = true;
    enableCb.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();

    expect(calls).toContainEqual(['feature-flag-set', 'REMOTE_MODEL', true]);
    expect(saveBtn.disabled).toBe(false);
  });

  it('enable-remote toggle off disables form fields', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc({ remoteEnabled: true });
    mountModel(root, rpc);
    await flush();

    const enableCb = root.querySelector<HTMLInputElement>('[data-role="remote-enable"]')!;
    const saveBtn = root.querySelector<HTMLButtonElement>('[data-role="save"]')!;

    enableCb.checked = false;
    enableCb.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();

    expect(saveBtn.disabled).toBe(true);
  });

  // ── E2: placeholder guard ──────────────────────────────────────────────────

  it('save button does NOT call remote-key-set when key input equals KEY_PLACEHOLDER', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc({ remoteEnabled: true });
    mountModel(root, rpc);
    await flush();

    const apiKeyInput = root.querySelector<HTMLInputElement>('[data-role="apiKey"]')!;
    const saveBtn = root.querySelector<HTMLButtonElement>('[data-role="save"]')!;

    // Simulate user re-typing the placeholder bullets.
    apiKeyInput.value = KEY_PLACEHOLDER;
    saveBtn.click();
    await flush();

    expect(calls.some(([m]) => m === 'remote-key-set')).toBe(false);
  });

  it('save button does NOT call remote-key-set when key input is whitespace only', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc({ remoteEnabled: true });
    mountModel(root, rpc);
    await flush();

    const apiKeyInput = root.querySelector<HTMLInputElement>('[data-role="apiKey"]')!;
    const saveBtn = root.querySelector<HTMLButtonElement>('[data-role="save"]')!;

    apiKeyInput.value = '   ';
    saveBtn.click();
    await flush();

    expect(calls.some(([m]) => m === 'remote-key-set')).toBe(false);
  });

  // ── E3: toggle failure reverts checkbox and shows error ────────────────────

  it('enable-remote toggle: RPC failure reverts checkbox and shows inline error', async () => {
    const root = document.createElement('div');
    const rpc = vi.fn(async (method: string) => {
      if (method === 'feature-flag-get') return false;
      if (method === 'remote-config-get') return null;
      if (method === 'feature-flag-set') throw new Error('RPC failed');
      return undefined;
    }) as unknown as RpcClient;
    mountModel(root, rpc);
    await flush();

    const enableCb = root.querySelector<HTMLInputElement>('[data-role="remote-enable"]')!;
    expect(enableCb.checked).toBe(false);

    enableCb.checked = true;
    enableCb.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();

    expect(enableCb.checked).toBe(false);
    const errorEl = root.querySelector<HTMLElement>('[data-role="toggle-error"]')!;
    expect(errorEl.textContent).toMatch(/Failed/i);
  });
});

