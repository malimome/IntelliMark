import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SnippetRow } from '../../../src/storage/snippets.js';
import type { LexIndex } from '../../../src/query/lex.js';

// ---------------------------------------------------------------------------
// Module mocks — declared before any imports from the module under test.
// ---------------------------------------------------------------------------
vi.mock('../../../src/storage/items.js', () => ({
  items: { getByCanonicalUrl: vi.fn() },
}));

vi.mock('../../../src/storage/snippets.js', async () => {
  const actual = await vi.importActual<typeof import('../../../src/storage/snippets.js')>(
    '../../../src/storage/snippets.js',
  );
  return {
    ...actual,
    snippets: {
      upsert: vi.fn().mockResolvedValue(undefined),
      getByHash: vi.fn().mockResolvedValue(undefined),
      deleteByItemId: vi.fn().mockResolvedValue(undefined),
    },
  };
});

vi.mock('../../../src/storage/vectors.js', () => ({
  vectors: {
    getOrPut: vi.fn().mockResolvedValue({ hash: 'vec-hash', reused: false }),
  },
}));

vi.mock('../../../src/models/router.js', () => ({
  embedIndex: vi.fn(),
  getModelId: vi.fn().mockReturnValue('local:MiniLM-L6-v2'),
}));

vi.mock('../../../src/indexer/handlers.js', () => ({
  getSharedLex: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Lazy imports after vi.mock declarations.
// ---------------------------------------------------------------------------
const { handleSnippet } = await import('../../../src/indexer/snippet-handler.js');
const { items } = await import('../../../src/storage/items.js');
const { snippets } = await import('../../../src/storage/snippets.js');
const { vectors } = await import('../../../src/storage/vectors.js');
const { embedIndex, getModelId } = await import('../../../src/models/router.js');
const { getSharedLex } = await import('../../../src/indexer/handlers.js');

const mockItems = vi.mocked(items);
const mockSnippets = vi.mocked(snippets);
const mockVectors = vi.mocked(vectors);
const mockEmbedIndex = vi.mocked(embedIndex);
const mockGetModelId = vi.mocked(getModelId);
const mockGetSharedLex = vi.mocked(getSharedLex);

const FAKE_ITEM = {
  id: 'item-123',
  source: 'bookmark' as const,
  url: 'https://example.com/page',
  canonicalUrl: 'https://example.com/page',
  title: 'Example Page',
  domain: 'example.com',
  createdAt: 1000,
  visitCount: 0,
  vectorHash: undefined,
};

function fakeVec(): Float32Array {
  return new Float32Array([0.1, 0.2, 0.3]);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSharedLex.mockReturnValue(undefined);
  mockItems.getByCanonicalUrl.mockResolvedValue(FAKE_ITEM);
  mockSnippets.upsert.mockResolvedValue(undefined);
  mockSnippets.getByHash.mockResolvedValue(undefined);
  mockVectors.getOrPut.mockResolvedValue({ hash: 'vh', reused: false });
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('handleSnippet — unfetchable path', () => {
  it('upserts an unfetchable stub and returns it without calling router', async () => {
    const result = await handleSnippet({ url: 'https://example.com/page', extracted: null });

    expect(result).not.toBeNull();
    expect(result!.status).toBe('unfetchable');
    expect(result!.text).toBe('');
    expect(result!.chunks).toHaveLength(0);
    expect(result!.itemId).toBe(FAKE_ITEM.id);
    expect(mockSnippets.upsert).toHaveBeenCalledOnce();
    // Router must NOT be invoked
    expect(mockEmbedIndex).not.toHaveBeenCalled();
    expect(mockVectors.getOrPut).not.toHaveBeenCalled();
  });

  it('deletes prior rows before upserting the unfetchable stub', async () => {
    await handleSnippet({ url: 'https://example.com/page', extracted: null });
    const deleteByItemId = vi.mocked(mockSnippets.deleteByItemId as ReturnType<typeof vi.fn>);
    expect(deleteByItemId).toHaveBeenCalledOnce();
    expect(deleteByItemId).toHaveBeenCalledWith(FAKE_ITEM.id);
    // delete must precede upsert
    expect(deleteByItemId.mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(mockSnippets.upsert).mock.invocationCallOrder[0]);
  });

  it('does not touch lex for unfetchable', async () => {
    const addSnippetText = vi.fn();
    mockGetSharedLex.mockReturnValue({ addSnippetText } as unknown as LexIndex);

    await handleSnippet({ url: 'https://example.com/page', extracted: null });
    expect(addSnippetText).not.toHaveBeenCalled();
  });
});

describe('handleSnippet — missing item', () => {
  it('returns null and logs a warning when no item exists for the URL', async () => {
    mockItems.getByCanonicalUrl.mockResolvedValue(undefined);
    const warns: string[] = [];
    const result = await handleSnippet(
      { url: 'https://example.com/page', extracted: null },
      { logger: { warn: (msg) => warns.push(msg) } },
    );

    expect(result).toBeNull();
    expect(mockSnippets.upsert).not.toHaveBeenCalled();
    expect(warns.length).toBeGreaterThan(0);
  });
});

describe('handleSnippet — invalid URL', () => {
  it('returns null and logs for an un-canonicalizable URL', async () => {
    const warns: string[] = [];
    const result = await handleSnippet(
      { url: 'not-a-valid-url', extracted: null },
      { logger: { warn: (msg) => warns.push(msg) } },
    );
    expect(result).toBeNull();
    expect(warns.length).toBeGreaterThan(0);
  });
});

describe('handleSnippet — happy path', () => {
  const EXTRACTED = {
    title: 'Test Article',
    text: 'First chunk content. Second sentence here. More words for the body of the article.',
    byline: null,
    siteName: null,
    lang: null,
    excerpt: null,
  };

  it('calls router.embedIndex with chunk texts and stores vectors + snippet', async () => {
    // Text is short enough to produce a single chunk
    mockEmbedIndex.mockResolvedValue([fakeVec()]);

    const result = await handleSnippet({ url: 'https://example.com/page', extracted: EXTRACTED });

    expect(result).not.toBeNull();
    expect(result!.status).toBe('ok');
    expect(result!.itemId).toBe(FAKE_ITEM.id);
    expect(result!.chunks.length).toBeGreaterThan(0);

    // Router called with chunk texts
    expect(mockEmbedIndex).toHaveBeenCalledOnce();
    const [calledTexts] = mockEmbedIndex.mock.calls[0];
    expect(calledTexts.length).toBeGreaterThan(0);
    calledTexts.forEach((t) => expect(typeof t).toBe('string'));

    // vectors.getOrPut called once per chunk
    expect(mockVectors.getOrPut).toHaveBeenCalledTimes(result!.chunks.length);

    // snippet upserted
    expect(mockSnippets.upsert).toHaveBeenCalledOnce();
    const [upsertedRow] = mockSnippets.upsert.mock.calls[0] as [SnippetRow];
    expect(upsertedRow.chunks.length).toBe(result!.chunks.length);
    // modelId must reflect getModelId(), not the old 'unknown' placeholder
    expect(upsertedRow.modelId).toBe(mockGetModelId());
    expect(upsertedRow.modelId).not.toBe('unknown');
  });

  it('calls lex.addSnippetText with chunk-0 prefix (≤500 chars)', async () => {
    const addSnippetText = vi.fn();
    mockGetSharedLex.mockReturnValue({ addSnippetText } as unknown as LexIndex);
    mockEmbedIndex.mockResolvedValue([fakeVec()]);

    await handleSnippet({ url: 'https://example.com/page', extracted: EXTRACTED });

    expect(addSnippetText).toHaveBeenCalledOnce();
    const [calledId, calledSnippet] = addSnippetText.mock.calls[0] as [string, string];
    expect(calledId).toBe(FAKE_ITEM.id);
    expect(typeof calledSnippet).toBe('string');
    expect(calledSnippet.length).toBeLessThanOrEqual(500);
  });

  it('does not call lex when no shared lex is set', async () => {
    mockGetSharedLex.mockReturnValue(undefined);
    mockEmbedIndex.mockResolvedValue([fakeVec()]);

    // Should not throw
    await expect(
      handleSnippet({ url: 'https://example.com/page', extracted: EXTRACTED }),
    ).resolves.not.toBeNull();
  });

  it('caps text at 8 KB before chunking', async () => {
    // Build text > 8 KB
    const longText = 'word '.repeat(5000); // ~25 KB
    const bigExtracted = { ...EXTRACTED, text: longText };
    const chunkCount = 5; // arbitrary — we just need enough vecs
    mockEmbedIndex.mockResolvedValue(Array.from({ length: chunkCount }, () => fakeVec()));

    const result = await handleSnippet({ url: 'https://example.com/page', extracted: bigExtracted });

    expect(result).not.toBeNull();
    // Persisted text must be within 8192 bytes
    expect(result!.bytes).toBeLessThanOrEqual(8192);
    expect(new TextEncoder().encode(result!.text).length).toBeLessThanOrEqual(8192);
  });

  it('preserves createdAt from existing snippet row', async () => {
    const existingCreatedAt = 42000;
    mockSnippets.getByHash.mockResolvedValue({
      hash: 'existing-hash',
      createdAt: existingCreatedAt,
    } as SnippetRow);
    mockEmbedIndex.mockResolvedValue([fakeVec()]);

    const now = 99000;
    const result = await handleSnippet(
      { url: 'https://example.com/page', extracted: EXTRACTED },
      { now: () => now },
    );

    expect(result!.createdAt).toBe(existingCreatedAt);
    expect(result!.updatedAt).toBe(now);
  });

  it('deletes prior rows before upserting to prevent duplicate accumulation', async () => {
    mockEmbedIndex.mockResolvedValue([fakeVec()]);

    // Call handleSnippet twice for the same item
    await handleSnippet({ url: 'https://example.com/page', extracted: EXTRACTED });
    await handleSnippet({ url: 'https://example.com/page', extracted: EXTRACTED });

    const deleteByItemId = vi.mocked(mockSnippets.deleteByItemId as ReturnType<typeof vi.fn>);
    expect(deleteByItemId).toHaveBeenCalledTimes(2);
    expect(deleteByItemId).toHaveBeenCalledWith(FAKE_ITEM.id);
    // Each call must delete before upserting
    expect(mockSnippets.upsert).toHaveBeenCalledTimes(2);
  });
});
