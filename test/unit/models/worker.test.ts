import { describe, it, expect, vi } from 'vitest';
import type { EmbedRequest, EmbedResponse } from '../../../src/models/protocol.js';

vi.mock('../../../src/shared/config.js', () => ({
  CONFIG: { MODEL_ID: 'test-model', BROWSER: 'chromium', BUILD_ID: 'test' },
  MAX_EMBED_BATCH: 8,
}));

// Singleton vi.fn() so worker and test share the same traceable function reference.
const pipeImpl = vi.fn(async (texts: string[]) => ({
  data: new Float32Array(texts.length * 384).fill(0.1),
  dims: [texts.length, 384],
}));

vi.mock('@xenova/transformers', () => ({
  pipeline: vi.fn(async () => pipeImpl),
}));

describe('models/worker', () => {
  it('batches up to 8 texts per pipeline call', async () => {
    const mod = await import('../../../src/models/worker.js');
    const transformers = await import('@xenova/transformers');
    const inputs = Array.from({ length: 10 }, (_, i) => `text ${i}`);
    const req: EmbedRequest = { id: 1, texts: inputs };
    const resp = await mod.handleEmbed(req);
    expect(resp.ok).toBe(true);
    if (resp.ok) expect(resp.vectors.length).toBe(10);
    // 10 texts, batch=8 → pipeline called twice
    const pipe = await (transformers as unknown as { pipeline: () => Promise<(t: string[]) => unknown> }).pipeline();
    expect(vi.mocked(pipe).mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('reports errors via response', async () => {
    vi.doMock('@xenova/transformers', () => ({ pipeline: async () => { throw new Error('boom'); } }));
    vi.resetModules();
    const mod = await import('../../../src/models/worker.js');
    const resp: EmbedResponse = await mod.handleEmbed({ id: 2, texts: ['x'] });
    expect(resp.ok).toBe(false);
    if (!resp.ok) expect(resp.error).toMatch(/boom/);
  });

  it('clears pipePromise after a transient failure so the next call retries', async () => {
    // Use a stateful mock: first pipeline() call throws, second succeeds.
    let attempt = 0;
    const succeedingPipe = vi.fn(async (texts: string[]) => ({
      data: new Float32Array(texts.length * 384).fill(0.2),
      dims: [texts.length, 384],
    }));
    vi.doMock('@xenova/transformers', () => ({
      pipeline: vi.fn(async () => {
        attempt++;
        if (attempt === 1) throw new Error('offline');
        return succeedingPipe;
      }),
    }));
    vi.resetModules();
    const mod = await import('../../../src/models/worker.js');

    // First call: dynamic-import succeeds but pipeline() throws → pipePromise must be cleared.
    const resp1: EmbedResponse = await mod.handleEmbed({ id: 10, texts: ['a'] });
    expect(resp1.ok).toBe(false);
    if (!resp1.ok) expect(resp1.error).toMatch(/offline/);

    // Second call: pipePromise was cleared by the fix; pipeline() now succeeds.
    const resp2: EmbedResponse = await mod.handleEmbed({ id: 11, texts: ['b'] });
    // eslint-disable-next-line no-console
    expect(resp2.ok).toBe(true);
    expect(attempt).toBe(2); // pipeline was called twice, confirming a fresh attempt
  });
});
