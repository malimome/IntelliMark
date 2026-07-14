import { describe, it, expect, beforeEach } from 'vitest';
import { embedQuery, embedIndex } from '../../../src/models/router.js';
import { setWorkerFactory, resetWorker } from '../../../src/models/local.js';
import type { WorkerLike, EmbedRequest, EmbedResponse } from '../../../src/models/protocol.js';

function fakeWorker(): WorkerLike {
  const listeners = new Set<(ev: MessageEvent<EmbedResponse>) => void>();
  return {
    postMessage(req: EmbedRequest) {
      const vectors = req.texts.map(() => new Float32Array([1, 2, 3]));
      queueMicrotask(() => listeners.forEach((l) => l({ data: { id: req.id, ok: true, vectors } } as MessageEvent<EmbedResponse>)));
    },
    addEventListener(_t, h) { listeners.add(h); },
    removeEventListener(_t, h) { listeners.delete(h); },
  };
}

describe('models/router', () => {
  beforeEach(() => { resetWorker(); setWorkerFactory(fakeWorker); });

  it('embedQuery returns a single vector', async () => {
    const v = await embedQuery('hi');
    expect(v).toBeInstanceOf(Float32Array);
    expect(v.length).toBe(3);
  });

  it('embedIndex passes through to local', async () => {
    const vs = await embedIndex(['a', 'b']);
    expect(vs.length).toBe(2);
  });
});
