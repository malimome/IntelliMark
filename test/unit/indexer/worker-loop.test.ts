import { describe, it, expect, beforeEach } from 'vitest';
import { jobs } from '../../../src/storage/jobs.js';
import { items } from '../../../src/storage/items.js';
import { runOnce } from '../../../src/indexer/worker-loop.js';
import { setWorkerFactory, resetWorker } from '../../../src/models/local.js';
import type { WorkerLike, EmbedRequest, EmbedResponse } from '../../../src/models/protocol.js';

function fakeWorker(): WorkerLike {
  const listeners = new Set<(ev: MessageEvent<EmbedResponse>) => void>();
  return {
    postMessage(req: EmbedRequest) {
      const vectors = req.texts.map(() => new Float32Array([0.1, 0.2]));
      queueMicrotask(() => listeners.forEach((l) => l({ data: { id: req.id, ok: true, vectors } } as MessageEvent<EmbedResponse>)));
    },
    addEventListener(_t, h) { listeners.add(h); },
    removeEventListener(_t, h) { listeners.delete(h); },
  };
}

beforeEach(() => { resetWorker(); setWorkerFactory(fakeWorker); });

describe('runOnce', () => {
  it('processes index-bookmark and writes item + vector', async () => {
    await jobs.enqueue({
      type: 'index-bookmark',
      payload: { id: 'b1', url: 'https://Example.com/a', title: 'Ex', folderPath: ['Root'], createdAt: 1 },
    });
    const worked = await runOnce({ leaseHolder: 'test' });
    expect(worked).toBe(true);
    const row = await items.getByCanonicalUrl('https://example.com/a');
    expect(row?.title).toBe('Ex');
    expect(row?.vectorHash).toBeDefined();
    expect(await jobs.pending()).toEqual([]);
  });

  it('marks unknown handlers as failed', async () => {
    await jobs.enqueue({ type: 'autotag', payload: {} });
    const worked = await runOnce({ leaseHolder: 'test' });
    expect(worked).toBe(true);
    const pending = await jobs.pending();
    expect(pending[0]?.lastError).toMatch(/NotImplemented/);
  });

  it('returns false when no jobs are pending', async () => {
    expect(await runOnce({ leaseHolder: 'test' })).toBe(false);
  });
});
