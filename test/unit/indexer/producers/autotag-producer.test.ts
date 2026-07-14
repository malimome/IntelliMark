/**
 * Tests that index-bookmark enqueues an autotag job when the AUTOTAG
 * feature flag is enabled, and skips it when disabled (P4-T8 producer path).
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { handlers, setSharedLex } from '../../../../src/indexer/handlers.js';
import { setWorkerFactory, resetWorker } from '../../../../src/models/local.js';
import type { WorkerLike, EmbedRequest, EmbedResponse } from '../../../../src/models/protocol.js';
import type { IndexPayload } from '../../../../src/indexer/handlers.js';

// ── Fake worker ───────────────────────────────────────────────────────────────
function fakeWorker(): WorkerLike {
  const listeners = new Set<(ev: MessageEvent<EmbedResponse>) => void>();
  return {
    postMessage(req: EmbedRequest) {
      const vectors = req.texts.map(() => new Float32Array([0.1, 0.2]));
      queueMicrotask(() =>
        listeners.forEach((l) =>
          l({ data: { id: req.id, ok: true, vectors } } as MessageEvent<EmbedResponse>),
        ),
      );
    },
    addEventListener(_t, h) { listeners.add(h); },
    removeEventListener(_t, h) { listeners.delete(h); },
  };
}

// ── Module mocks ─────────────────────────────────────────────────────────────

const mockGetFeatureFlag = vi.fn();
vi.mock('../../../../src/shared/features.js', () => ({
  getFeatureFlag: (...args: unknown[]) => mockGetFeatureFlag(args[0] as string),
}));

// ── Tests ─────────────────────────────────────────────────────────────────────

const BOOKMARK: IndexPayload = {
  id: 'bk-producer',
  url: 'https://example.com/react-perf',
  title: 'React Performance Tips',
  source: 'bookmark',
  createdAt: 2000,
};

beforeEach(() => {
  resetWorker();
  setWorkerFactory(fakeWorker);
  setSharedLex(undefined);
  vi.clearAllMocks();
});

describe('index-bookmark autotag producer', () => {
  it('enqueues an autotag job when AUTOTAG flag is on', async () => {
    mockGetFeatureFlag.mockResolvedValue(true);

    await handlers['index-bookmark'](BOOKMARK);

    const { jobs } = await import('../../../../src/storage/jobs.js');
    const pending = await jobs.pending();
    const autotagJob = pending.find(j => j.type === 'autotag');
    expect(autotagJob).toBeDefined();
    expect((autotagJob!.payload as { itemId: string }).itemId).toBe('bk-producer');
  });

  it('does NOT enqueue an autotag job when AUTOTAG flag is off', async () => {
    mockGetFeatureFlag.mockResolvedValue(false);

    await handlers['index-bookmark'](BOOKMARK);

    const { jobs } = await import('../../../../src/storage/jobs.js');
    const pending = await jobs.pending();
    const autotagJob = pending.find(j => j.type === 'autotag');
    expect(autotagJob).toBeUndefined();
  });

  it('does NOT enqueue an autotag job for history items', async () => {
    mockGetFeatureFlag.mockResolvedValue(true);

    await handlers['index-history']({
      ...BOOKMARK,
      id: 'h-producer',
      source: 'history',
    } as IndexPayload);

    const { jobs } = await import('../../../../src/storage/jobs.js');
    const pending = await jobs.pending();
    const autotagJob = pending.find(j => j.type === 'autotag');
    expect(autotagJob).toBeUndefined();
  });

  it('does NOT enqueue an autotag job for tab items', async () => {
    mockGetFeatureFlag.mockResolvedValue(true);

    await handlers['index-tab']({
      ...BOOKMARK,
      id: 't-producer',
      source: 'tab',
    } as IndexPayload);

    const { jobs } = await import('../../../../src/storage/jobs.js');
    const pending = await jobs.pending();
    const autotagJob = pending.find(j => j.type === 'autotag');
    expect(autotagJob).toBeUndefined();
  });
});
