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

const DEFAULT_DETAILED = {
  totalBytes: 5 * 1024 * 1024,
  budgetBytes: 50 * 1024 * 1024,
  items: { count: 10, bytes: 1024 * 100 },
  vectors: { count: 8, bytes: 1024 * 200 },
  snippets: { count: 3, bytes: 1024 * 50 },
  lex: { bytes: 1024 * 30 },
  meta: { bytes: 512 },
  jobs: { count: 2, bytes: 256 },
};

function makeRpc(): { rpc: RpcClient; calls: Array<[string, ...unknown[]]> } {
  const calls: Array<[string, ...unknown[]]> = [];
  const rpc = vi.fn(async (method: string, ...args: unknown[]) => {
    calls.push([method, ...args]);
    if (method === 'storage-usage-detailed') return DEFAULT_DETAILED;
    if (method === 'export-profile') return { json: '{"version":1,"schemaVersion":1,"modelId":"unset","createdAt":0,"items":[],"vectors":[],"snippets":[],"meta":[]}' };
    if (method === 'import-profile') return { items: 3, vectors: 2, snippets: 1, skipped: 0, reembedEnqueued: 0 };
    return undefined;
  }) as unknown as RpcClient;
  return { rpc, calls };
}

describe('storage section', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('calls storage-usage-detailed on mount', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc();
    mountStorage(root, rpc);
    await flush();
    expect(calls.some(([m]) => m === 'storage-usage-detailed')).toBe(true);
  });

  it('renders 6 bar segments (one per store)', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc();
    mountStorage(root, rpc);
    await flush();
    const segs = root.querySelectorAll('.bar-seg');
    expect(segs.length).toBe(6);
  });

  it('renders store labels in legend', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc();
    mountStorage(root, rpc);
    await flush();
    expect(root.textContent).toMatch(/Items/);
    expect(root.textContent).toMatch(/Vectors/);
    expect(root.textContent).toMatch(/Snippets/);
    expect(root.textContent).toMatch(/Lex index/);
    expect(root.textContent).toMatch(/Meta/);
    expect(root.textContent).toMatch(/Jobs/);
  });

  it('renders row counts in legend for stores with counts', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc();
    mountStorage(root, rpc);
    await flush();
    // items has count 10
    expect(root.textContent).toMatch(/10 rows/);
    // vectors has count 8
    expect(root.textContent).toMatch(/8 rows/);
  });

  it('renders total/budget line', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc();
    mountStorage(root, rpc);
    await flush();
    expect(root.textContent).toMatch(/Used:/);
    expect(root.textContent).toMatch(/Budget:/);
  });

  it('slider change triggers storage-set-budget after debounce', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc();
    mountStorage(root, rpc);
    await flush();

    const slider = root.querySelector<HTMLInputElement>('input[type="range"]')!;
    slider.value = '100';
    slider.dispatchEvent(new Event('input', { bubbles: true }));

    expect(calls.filter(([m]) => m === 'storage-set-budget').length).toBe(0);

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

    btn.click();
    expect(btn.textContent).toMatch(/Confirm/);
    expect(calls.filter(([m]) => m === 'clear-all').length).toBe(0);

    btn.click();
    await flush(10);
    expect(calls.filter(([m]) => m === 'clear-all').length).toBe(1);
  });

  it('rebuild lex button calls rebuild-lex after confirm', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc();
    mountStorage(root, rpc);
    await flush();

    vi.stubGlobal('confirm', () => true);
    const btn = root.querySelector<HTMLButtonElement>('.btn-rebuild-lex')!;
    btn.click();
    await flush(10);

    expect(calls.some(([m]) => m === 'rebuild-lex')).toBe(true);
  });

  it('rebuild vectors button calls rebuild-vectors after confirm', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc();
    mountStorage(root, rpc);
    await flush();

    vi.stubGlobal('confirm', () => true);
    const btn = root.querySelector<HTMLButtonElement>('.btn-rebuild-vectors')!;
    btn.click();
    await flush(10);

    expect(calls.some(([m]) => m === 'rebuild-vectors')).toBe(true);
  });

  it('clear history button calls clear-history-index after confirm', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc();
    mountStorage(root, rpc);
    await flush();

    vi.stubGlobal('confirm', () => true);
    const btn = root.querySelector<HTMLButtonElement>('.btn-clear-history')!;
    btn.click();
    await flush(10);

    expect(calls.some(([m]) => m === 'clear-history-index')).toBe(true);
  });

  it('rebuild button is disabled while running and shows spinner text', async () => {
    let resolveRpc!: () => void;
    const slowRpc = vi.fn(async (method: string) => {
      if (method === 'storage-usage-detailed') return DEFAULT_DETAILED;
      if (method === 'rebuild-lex') {
        await new Promise<void>((r) => { resolveRpc = r; });
      }
      return undefined;
    }) as unknown as RpcClient;

    const root = document.createElement('div');
    mountStorage(root, slowRpc);
    await flush();

    vi.stubGlobal('confirm', () => true);
    const btn = root.querySelector<HTMLButtonElement>('.btn-rebuild-lex')!;
    btn.click();
    await flush(2);

    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toBe('…');

    resolveRpc();
    await flush(10);

    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toBe('Rebuild lex index');
  });

  it('rebuild button does NOT call RPC when confirm is cancelled', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc();
    mountStorage(root, rpc);
    await flush();

    vi.stubGlobal('confirm', () => false);
    const btn = root.querySelector<HTMLButtonElement>('.btn-rebuild-lex')!;
    btn.click();
    await flush(10);

    expect(calls.some(([m]) => m === 'rebuild-lex')).toBe(false);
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

// ---------------------------------------------------------------------------
// Backup & restore section
// ---------------------------------------------------------------------------

describe('storage section — backup & restore', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders export and import buttons', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc();
    mountStorage(root, rpc);
    await flush();
    expect(root.querySelector('.btn-export')).not.toBeNull();
    expect(root.querySelector('.btn-import')).not.toBeNull();
  });

  it('renders a hidden file input accepting .json', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc();
    mountStorage(root, rpc);
    await flush();
    const input = root.querySelector<HTMLInputElement>('input[type=file]');
    expect(input).not.toBeNull();
    expect(input!.accept).toBe('.json');
  });

  it('export button calls export-profile RPC', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc();
    mountStorage(root, rpc);
    await flush();

    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const btn = root.querySelector<HTMLButtonElement>('.btn-export')!;
    btn.click();
    await flush(10);

    expect(calls.some(([m]) => m === 'export-profile')).toBe(true);
  });

  it('export button is disabled while running and re-enabled after', async () => {
    let resolveExport!: (v: { json: string }) => void;
    const slowRpc = vi.fn(async (method: string) => {
      if (method === 'storage-usage-detailed') return DEFAULT_DETAILED;
      if (method === 'export-profile') {
        return new Promise<{ json: string }>((res) => { resolveExport = res; });
      }
      return undefined;
    }) as unknown as RpcClient;

    const root = document.createElement('div');
    mountStorage(root, slowRpc);
    await flush();

    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const btn = root.querySelector<HTMLButtonElement>('.btn-export')!;
    btn.click();
    await flush(2);

    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toBe('…');

    resolveExport({ json: '{}' });
    await flush(10);

    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toBe('Export profile');
  });

  it('import button triggers file input click', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc();
    mountStorage(root, rpc);
    await flush();

    const fileInput = root.querySelector<HTMLInputElement>('input[type=file]')!;
    const clickSpy = vi.spyOn(fileInput, 'click').mockImplementation(() => {});
    const btn = root.querySelector<HTMLButtonElement>('.btn-import')!;
    btn.click();
    await flush();

    expect(clickSpy).toHaveBeenCalled();
  });

  it('file-change with confirm calls import-profile RPC', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc();
    mountStorage(root, rpc);
    await flush();

    vi.stubGlobal('confirm', () => true);

    const dumpJson = JSON.stringify({
      version: 1, schemaVersion: 1, modelId: 'unset',
      createdAt: 0, items: [], vectors: [], snippets: [], meta: [],
    });

    class MockFileReader {
      onload: ((e: Event) => void) | null = null;
      readonly result = dumpJson;
      readAsText = () => {
        setTimeout(() => this.onload?.({} as Event), 0);
      };
    }
    vi.stubGlobal('FileReader', MockFileReader);

    const fileInput = root.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(fileInput, 'files', {
      get: () => [new File([dumpJson], 'test.json', { type: 'application/json' })],
      configurable: true,
    });
    fileInput.dispatchEvent(new Event('change'));

    await vi.runAllTimersAsync();
    await flush(10);

    expect(calls.some(([m]) => m === 'import-profile')).toBe(true);
  });

  it('file-change with confirm=false does NOT call import-profile', async () => {
    const root = document.createElement('div');
    const { rpc, calls } = makeRpc();
    mountStorage(root, rpc);
    await flush();

    vi.stubGlobal('confirm', () => false);

    const dumpJson = '{"version":1}';

    class MockFileReader {
      onload: ((e: Event) => void) | null = null;
      readonly result = dumpJson;
      readAsText = () => {
        setTimeout(() => this.onload?.({} as Event), 0);
      };
    }
    vi.stubGlobal('FileReader', MockFileReader);

    const fileInput = root.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(fileInput, 'files', {
      get: () => [new File([dumpJson], 'test.json')],
      configurable: true,
    });
    fileInput.dispatchEvent(new Event('change'));

    await vi.runAllTimersAsync();
    await flush(10);

    expect(calls.some(([m]) => m === 'import-profile')).toBe(false);
  });

  it('shows import result counts in backup-status element', async () => {
    const root = document.createElement('div');
    const { rpc } = makeRpc();
    mountStorage(root, rpc);
    await flush();

    vi.stubGlobal('confirm', () => true);

    const dumpJson = '{"version":1}';

    class MockFileReader {
      onload: ((e: Event) => void) | null = null;
      readonly result = dumpJson;
      readAsText = () => {
        setTimeout(() => this.onload?.({} as Event), 0);
      };
    }
    vi.stubGlobal('FileReader', MockFileReader);

    const fileInput = root.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(fileInput, 'files', {
      get: () => [new File([dumpJson], 'test.json')],
      configurable: true,
    });
    fileInput.dispatchEvent(new Event('change'));

    await vi.runAllTimersAsync();
    await flush(10);

    const status = root.querySelector('.backup-status');
    expect(status?.textContent).toMatch(/items/i);
  });
});
