/**
 * Unit tests for the 'autotag' job handler (P4-T8).
 *
 * The handler is exercised directly via handlers['autotag'](payload).
 * Remote client, feature flags, remote config, API key, and snippets are
 * all provided through vi.mock so no real network or storage calls are made.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { handlers, setSharedLex, getSharedLex } from '../../../src/indexer/handlers.js';
import { createLex } from '../../../src/query/lex.js';
import { setWorkerFactory, resetWorker } from '../../../src/models/local.js';
import type { WorkerLike, EmbedRequest, EmbedResponse } from '../../../src/models/protocol.js';

// ── Fake worker (required to bootstrap the items/vectors layer) ──────────────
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
vi.mock('../../../src/shared/features.js', () => ({
  getFeatureFlag: (...args: unknown[]) => mockGetFeatureFlag(args[0] as string),
}));

const mockGetRemoteConfig = vi.fn();
vi.mock('../../../src/storage/remote-config.js', () => ({
  getRemoteConfig: () => mockGetRemoteConfig(),
}));

const mockGetRemoteApiKey = vi.fn();
vi.mock('../../../src/storage/settings-secret.js', () => ({
  getRemoteApiKey: (...args: unknown[]) => mockGetRemoteApiKey(args[0] as string),
}));

const mockTag = vi.fn();
const mockCreateRemoteClient = vi.fn(() => ({ tag: mockTag }));
vi.mock('../../../src/models/remote.js', () => ({
  createRemoteClient: (_cfg: unknown) => mockCreateRemoteClient(),
}));

const mockGetByItemId = vi.fn();
vi.mock('../../../src/storage/snippets.js', () => ({
  snippets: { getByItemId: (...args: unknown[]) => mockGetByItemId(args[0] as string) },
  NotImplementedError: class NotImplementedError extends Error {
    constructor(phase: string) { super(`NotImplemented(${phase})`); }
  },
}));

// ── Default happy-path config ─────────────────────────────────────────────────

const REMOTE_CFG = {
  provider: 'openai' as const,
  baseUrl: 'https://api.openai.com/v1',
  embedModel: 'text-embedding-3-small',
  chatModel: 'gpt-4o-mini',
};

beforeEach(async () => {
  resetWorker();
  setWorkerFactory(fakeWorker);
  setSharedLex(undefined);
  vi.clearAllMocks();

  // Defaults: AUTOTAG on, config present, key present, no snippet
  mockGetFeatureFlag.mockResolvedValue(true);
  mockGetRemoteConfig.mockResolvedValue(REMOTE_CFG);
  mockGetRemoteApiKey.mockResolvedValue('sk-test-key');
  mockTag.mockResolvedValue(['javascript', 'web-performance', 'typescript']);
  mockGetByItemId.mockResolvedValue(undefined);

  // Seed an item in the real fake-IDB so getById() can find it
  const { items } = await import('../../../src/storage/items.js');
  await items.upsert({
    id: 'bk-test',
    source: 'bookmark',
    url: 'https://typescript.dev',
    title: 'TypeScript Deep Dive',
    createdAt: 1000,
    visitCount: 0,
  });
});

// ── Tests ────────────────────────────────────────────────────────────────────

describe('autotag handler — happy path', () => {
  it('calls remote client, merges tags, updates item, returns {tags}', async () => {
    const result = await handlers['autotag']({ itemId: 'bk-test' }) as { tags: string[] };

    expect(mockTag).toHaveBeenCalledWith('TypeScript Deep Dive', 'https://typescript.dev', null);
    expect(result.tags).toEqual(['javascript', 'web-performance', 'typescript']);

    // Item should now have the merged tags
    const { items } = await import('../../../src/storage/items.js');
    const saved = await items.getById('bk-test');
    expect(saved?.tags).toEqual(['javascript', 'web-performance', 'typescript']);
  });

  it('deduplicates existing tags with new ones', async () => {
    // Pre-populate item with one existing tag
    const { items } = await import('../../../src/storage/items.js');
    await items.upsert({
      id: 'bk-test',
      source: 'bookmark',
      url: 'https://typescript.dev',
      title: 'TypeScript Deep Dive',
      createdAt: 1000,
      visitCount: 0,
      tags: ['javascript'],
    });

    mockTag.mockResolvedValue(['javascript', 'nodejs', 'typescript']);

    const result = await handlers['autotag']({ itemId: 'bk-test' }) as { tags: string[] };
    // 'javascript' appears only once
    expect(result.tags).toEqual(['javascript', 'nodejs', 'typescript']);
    expect(result.tags.filter(t => t === 'javascript')).toHaveLength(1);
  });

  it('caps merged tags at 8', async () => {
    const { items } = await import('../../../src/storage/items.js');
    await items.upsert({
      id: 'bk-test',
      source: 'bookmark',
      url: 'https://typescript.dev',
      title: 'TypeScript Deep Dive',
      createdAt: 1000,
      visitCount: 0,
      tags: ['a', 'b', 'c', 'd', 'e'],
    });

    mockTag.mockResolvedValue(['f', 'g', 'h', 'i', 'j']);

    const result = await handlers['autotag']({ itemId: 'bk-test' }) as { tags: string[] };
    expect(result.tags.length).toBeLessThanOrEqual(8);
  });

  it('passes snippet text (first 800 chars) to remote client', async () => {
    const longText = 'x'.repeat(1200);
    mockGetByItemId.mockResolvedValue({ chunks: [{ text: longText }] });

    await handlers['autotag']({ itemId: 'bk-test' });

    const calledSnippet = mockTag.mock.calls[0][2];
    expect(typeof calledSnippet).toBe('string');
    expect((calledSnippet as string).length).toBe(800);
  });

  it('refreshes shared lex entry after tagging', async () => {
    const lex = createLex();
    lex.add({ id: 'bk-test', title: 'TypeScript Deep Dive', url: 'https://typescript.dev' });
    setSharedLex(lex);

    await handlers['autotag']({ itemId: 'bk-test' });

    // After autotag, searching by new tag should find the item
    const hits = lex.search('javascript', 10);
    expect(hits.some(h => h.id === 'bk-test')).toBe(true);
    expect(getSharedLex()).toBe(lex);
  });
});

describe('autotag handler — flag off', () => {
  it('returns {tags: []} when AUTOTAG flag is disabled', async () => {
    mockGetFeatureFlag.mockResolvedValue(false);

    const result = await handlers['autotag']({ itemId: 'bk-test' }) as { tags: string[] };

    expect(result.tags).toEqual([]);
    expect(mockTag).not.toHaveBeenCalled();
  });
});

describe('autotag handler — no remote config', () => {
  it('returns {tags: []} when remote config is absent', async () => {
    mockGetRemoteConfig.mockResolvedValue(null);

    const result = await handlers['autotag']({ itemId: 'bk-test' }) as { tags: string[] };

    expect(result.tags).toEqual([]);
    expect(mockTag).not.toHaveBeenCalled();
  });
});

describe('autotag handler — no API key', () => {
  it('returns {tags: []} when API key is not stored', async () => {
    mockGetRemoteApiKey.mockResolvedValue(null);

    const result = await handlers['autotag']({ itemId: 'bk-test' }) as { tags: string[] };

    expect(result.tags).toEqual([]);
    expect(mockTag).not.toHaveBeenCalled();
  });
});

describe('autotag handler — missing item', () => {
  it('returns {tags: []} when item does not exist', async () => {
    const result = await handlers['autotag']({ itemId: 'does-not-exist' }) as { tags: string[] };

    expect(result.tags).toEqual([]);
    expect(mockTag).not.toHaveBeenCalled();
  });
});
