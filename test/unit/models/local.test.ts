import { describe, it, expect, beforeEach } from 'vitest';
import { embed, setWorkerFactory, resetWorker } from '../../../src/models/local.js';
import type { EmbedRequest, EmbedResponse, WorkerLike } from '../../../src/models/protocol.js';

function fakeWorker(): WorkerLike {
  const listeners = new Set<(ev: MessageEvent<EmbedResponse>) => void>();
  return {
    postMessage(req: EmbedRequest) {
      const vectors = req.texts.map((t) => {
        const v = new Float32Array(4);
        for (let i = 0; i < 4; i++) v[i] = (t.charCodeAt(i % t.length) || 0) / 255;
        return v;
      });
      queueMicrotask(() => listeners.forEach((l) => l({ data: { id: req.id, ok: true, vectors } } as MessageEvent<EmbedResponse>)));
    },
    addEventListener(_t, h) { listeners.add(h); },
    removeEventListener(_t, h) { listeners.delete(h); },
  };
}

describe('models/local facade', () => {
  beforeEach(() => { resetWorker(); setWorkerFactory(fakeWorker); });

  it('returns one vector per input', async () => {
    const vecs = await embed(['hello', 'world']);
    expect(vecs.length).toBe(2);
    expect(vecs[0]).toBeInstanceOf(Float32Array);
    expect(vecs[0].length).toBe(4);
  });

  it('propagates errors', async () => {
    setWorkerFactory(() => ({
      postMessage(req: EmbedRequest) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        queueMicrotask(() => (this as any)._h?.({ data: { id: req.id, ok: false, error: 'boom' } } as MessageEvent<EmbedResponse>));
      },
      addEventListener(_t: string, h: (ev: MessageEvent<EmbedResponse>) => void) { (this as unknown as { _h: unknown })._h = h; },
      removeEventListener() {},
    } as unknown as WorkerLike));
    await expect(embed(['x'])).rejects.toThrow(/boom/);
  });
});
