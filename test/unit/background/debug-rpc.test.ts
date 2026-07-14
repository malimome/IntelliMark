import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/platform/index.js', () => ({
  browser: {
    runtime: { onMessage: { addListener: vi.fn() } },
  },
}));

import { registerDebugHandlers, DEBUG_GET_ALL_ITEMS } from '../../../src/background/debug-rpc.js';
import { items } from '../../../src/storage/items.js';

describe('debug:getAllItems', () => {
  it('returns first 20 items + per-source counts', async () => {
    await items.upsert({ id: 'a', source: 'bookmark', url: 'https://a.com/', title: 'A', createdAt: 1, visitCount: 0 });
    await items.upsert({ id: 'b', source: 'history', url: 'https://b.com/', title: 'B', createdAt: 1, visitCount: 0 });
    await items.upsert({ id: 'c', source: 'tab', url: 'https://c.com/', title: 'C', createdAt: 1, visitCount: 0 });
    const handlers = new Map<string, (...a: unknown[]) => Promise<unknown>>();
    registerDebugHandlers((name, fn) => { handlers.set(name, fn); });
    const result = await handlers.get(DEBUG_GET_ALL_ITEMS)!() as { items: unknown[]; counts: Record<string, number> };
    expect(result.items.length).toBe(3);
    expect(result.counts).toEqual({ bookmark: 1, history: 1, tab: 1 });
  });
});
