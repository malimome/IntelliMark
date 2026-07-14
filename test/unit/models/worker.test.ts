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
});
