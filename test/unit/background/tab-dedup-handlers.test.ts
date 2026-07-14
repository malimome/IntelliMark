import { describe, it, expect, vi, beforeEach } from 'vitest';
import { tabDedupDetect, tabDedupClose } from '../../../src/background/tab-dedup-handlers.js';

// ─── Hoisted mock factories ────────────────────────────────────────────────────

const {
  mockTabsQuery,
  mockTabsRemove,
  mockGetByCanonicalUrl,
  mockVectorsGet,
  mockSnippetsGetByItemId,
} = vi.hoisted(() => ({
  mockTabsQuery: vi.fn(),
  mockTabsRemove: vi.fn().mockResolvedValue(undefined),
  mockGetByCanonicalUrl: vi.fn(),
  mockVectorsGet: vi.fn(),
  mockSnippetsGetByItemId: vi.fn(),
}));

// ─── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock('../../../src/platform/index.js', () => ({
  browser: {
    tabs: { query: mockTabsQuery, remove: mockTabsRemove },
  },
}));

vi.mock('../../../src/storage/items.js', () => ({
  items: { getByCanonicalUrl: mockGetByCanonicalUrl },
}));

vi.mock('../../../src/storage/vectors.js', () => ({
  vectors: { get: mockVectorsGet },
  decodeFp16: (bytes: Uint8Array) => {
    // Inverse of encodeF32: read back Float32 LE values.
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out = new Float32Array(bytes.byteLength / 4);
    for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
    return out;
  },
}));

vi.mock('../../../src/storage/snippets.js', () => ({
  snippets: { getByItemId: mockSnippetsGetByItemId },
}));

vi.mock('../../../src/indexer/canonicalize.js', () => ({
  canonicalize: (url: string) => {
    new URL(url); // throws for invalid URLs
    return { canonicalUrl: url, domain: new URL(url).hostname };
  },
}));

vi.mock('../../../src/query/dot-wasm.js', () => ({
  loadDot: vi.fn(async () => (a: Float32Array, b: Float32Array) => {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += a[i] * b[i];
    return s;
  }),
}));

// ─── Helpers ───────────────────────────────────────────────────────────────────

/** Packs a Float32Array into a Uint8Array (4 bytes/element, little-endian). */
function encodeF32(v: Float32Array): Uint8Array {
  const out = new Uint8Array(v.length * 4);
  const view = new DataView(out.buffer);
  for (let i = 0; i < v.length; i++) view.setFloat32(i * 4, v[i], true);
  return out;
}

function unitVec(values: number[]): Float32Array {
  const v = new Float32Array(values);
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  for (let i = 0; i < v.length; i++) v[i] /= norm;
  return v;
}

function makeItem(id: string, url: string, vectorHash?: string) {
  return {
    id,
    source: 'tab' as const,
    url,
    canonicalUrl: url,
    domain: new URL(url).hostname,
    title: `Title ${id}`,
    createdAt: Date.now(),
    visitCount: 1,
    vectorHash,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockTabsRemove.mockResolvedValue(undefined);
});

// ─── tabDedupDetect ────────────────────────────────────────────────────────────

describe('tabDedupDetect', () => {
  it('returns clusters for tabs whose vectors are near-identical', async () => {
    const vec1 = unitVec([1, 0.01, 0]);
    const vec2 = unitVec([1, 0.02, 0]); // dot ≈ 0.9999
    const vec3 = unitVec([0, 0, 1]);     // orthogonal

    mockTabsQuery.mockResolvedValue([
      { id: 10, url: 'https://a.com/1' },
      { id: 20, url: 'https://a.com/2' },
      { id: 30, url: 'https://a.com/3' },
    ]);
    mockGetByCanonicalUrl.mockImplementation((url: string) => {
      if (url === 'https://a.com/1') return makeItem('i1', url, 'h1');
      if (url === 'https://a.com/2') return makeItem('i2', url, 'h2');
      if (url === 'https://a.com/3') return makeItem('i3', url, 'h3');
      return undefined;
    });
    mockVectorsGet.mockImplementation((hash: string) => {
      if (hash === 'h1') return { hash: 'h1', bytes: encodeF32(vec1), norm: 1, modelId: 'm', createdAt: 0 };
      if (hash === 'h2') return { hash: 'h2', bytes: encodeF32(vec2), norm: 1, modelId: 'm', createdAt: 0 };
      if (hash === 'h3') return { hash: 'h3', bytes: encodeF32(vec3), norm: 1, modelId: 'm', createdAt: 0 };
      return undefined;
    });
    mockSnippetsGetByItemId.mockResolvedValue(undefined);

    const clusters = await tabDedupDetect();
    expect(clusters).toHaveLength(1);
    expect(clusters[0].members).toHaveLength(2);
    const memberIds = clusters[0].members.map((m) => m.itemId);
    expect(memberIds).toContain('i1');
    expect(memberIds).toContain('i2');
    expect(memberIds).not.toContain('i3');
  });

  it('falls back to snippet vectorHash when item.vectorHash is missing', async () => {
    const vec = unitVec([1, 0, 0]);

    mockTabsQuery.mockResolvedValue([
      { id: 1, url: 'https://b.com/1' },
      { id: 2, url: 'https://b.com/2' },
    ]);
    mockGetByCanonicalUrl.mockImplementation((url: string) => {
      const id = url === 'https://b.com/1' ? 'i1' : 'i2';
      return makeItem(id, url); // no vectorHash
    });
    mockSnippetsGetByItemId.mockImplementation((itemId: string) => ({
      chunks: [{ index: 0, text: 'hello', vectorHash: `snippet-${itemId}` }],
      status: 'ok',
    }));
    mockVectorsGet.mockImplementation(() => ({
      hash: 'x',
      bytes: encodeF32(vec),
      norm: 1,
      modelId: 'm',
      createdAt: 0,
    }));

    const clusters = await tabDedupDetect();
    expect(clusters).toHaveLength(1);
    expect(clusters[0].members).toHaveLength(2);
  });

  it('skips tabs with no matching item', async () => {
    mockTabsQuery.mockResolvedValue([{ id: 1, url: 'https://unknown.com/' }]);
    mockGetByCanonicalUrl.mockResolvedValue(undefined);
    mockSnippetsGetByItemId.mockResolvedValue(undefined);

    const clusters = await tabDedupDetect();
    expect(clusters).toHaveLength(0);
  });

  it('skips tabs whose URL cannot be canonicalized', async () => {
    mockTabsQuery.mockResolvedValue([{ id: 1, url: 'not-a-url' }]);
    const clusters = await tabDedupDetect();
    expect(clusters).toHaveLength(0);
  });
});

// ─── tabDedupClose ─────────────────────────────────────────────────────────────

describe('tabDedupClose', () => {
  it('calls browser.tabs.remove with given ids and returns count', async () => {
    const result = await tabDedupClose([5, 10, 15]);
    expect(mockTabsRemove).toHaveBeenCalledWith([5, 10, 15]);
    expect(result).toEqual({ closed: 3 });
  });
});
