import { describe, it, expect, beforeEach, vi } from 'vitest';
import { embed, setWorkerFactory, resetWorker } from '../../../src/models/local.js';
import type { EmbedRequest, EmbedResponse, WorkerLike } from '../../../src/models/protocol.js';

// Tracks the most-recently-created mock worker so tests can emit events on it.
let lastWorker: ReturnType<typeof makeWorker> | null = null;

function makeVec(t: string): Float32Array {
  const v = new Float32Array(4);
  for (let i = 0; i < 4; i++) v[i] = (t.charCodeAt(i % t.length) || 0) / 255;
  return v;
}

function makeWorker(opts?: { autoReply?: boolean; okResponse?: boolean }) {
  const { autoReply = true, okResponse = true } = opts ?? {};
  // Use a type-keyed map so 'message', 'error', 'messageerror' handlers are isolated.
  const listeners = new Map<string, Set<(ev: unknown) => void>>();

  const add = (type: string, h: (ev: unknown) => void) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type)!.add(h);
  };
  const remove = (type: string, h: (ev: unknown) => void) => {
    listeners.get(type)?.delete(h);
  };

  const w = {
    terminate: vi.fn(),
    postMessage(req: EmbedRequest) {
      if (!autoReply) return;
      const data: EmbedResponse = okResponse
        ? { id: req.id, ok: true, vectors: req.texts.map(makeVec) }
        : { id: req.id, ok: false, error: 'boom' };
      queueMicrotask(() =>
        listeners.get('message')?.forEach((h) => h({ data } as MessageEvent<EmbedResponse>)),
      );
    },
    addEventListener: add as unknown as WorkerLike['addEventListener'],
    removeEventListener: remove as unknown as WorkerLike['removeEventListener'],
    /** Test-only: manually fire an event (e.g. 'error') on this worker. */
    emit(type: string, ev: unknown = {}) {
      listeners.get(type)?.forEach((h) => h(ev));
    },
  };
  return w;
}

describe('models/local facade', () => {
  beforeEach(() => {
    lastWorker = null;
    resetWorker();
    setWorkerFactory(() => {
      lastWorker = makeWorker();
      return lastWorker as unknown as WorkerLike;
    });
  });

  it('returns one vector per input', async () => {
    const vecs = await embed(['hello', 'world']);
    expect(vecs.length).toBe(2);
    expect(vecs[0]).toBeInstanceOf(Float32Array);
    expect(vecs[0].length).toBe(4);
  });

  it('propagates worker error responses', async () => {
    resetWorker();
    setWorkerFactory(() => {
      lastWorker = makeWorker({ okResponse: false });
      return lastWorker as unknown as WorkerLike;
    });
    await expect(embed(['x'])).rejects.toThrow(/boom/);
  });

  it('rejects after configured timeout when worker never replies', async () => {
    resetWorker();
    setWorkerFactory(() => {
      lastWorker = makeWorker({ autoReply: false });
      return lastWorker as unknown as WorkerLike;
    });
    await expect(embed(['slow'], { timeoutMs: 30 })).rejects.toThrow(/timeout after 30ms/);
  });

  it('rejects all in-flight embeds when worker emits error', async () => {
    resetWorker();
    setWorkerFactory(() => {
      lastWorker = makeWorker({ autoReply: false });
      return lastWorker as unknown as WorkerLike;
    });

    const p1 = embed(['a'], { timeoutMs: 5_000 });
    const p2 = embed(['b'], { timeoutMs: 5_000 });

    // Trigger an error on the worker after both requests are in flight.
    lastWorker!.emit('error', { message: 'WASM OOM' });

    await expect(p1).rejects.toThrow(/worker error/);
    await expect(p2).rejects.toThrow(/worker error/);
  });

  it('rejects pending embeds with "terminated" when resetWorker is called', async () => {
    resetWorker();
    setWorkerFactory(() => {
      lastWorker = makeWorker({ autoReply: false });
      return lastWorker as unknown as WorkerLike;
    });

    const p = embed(['x'], { timeoutMs: 5_000 });
    resetWorker();

    await expect(p).rejects.toThrow(/worker terminated/);
    expect(lastWorker!.terminate).toHaveBeenCalledOnce();
  });
});
