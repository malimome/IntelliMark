// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Shared sendMessage mock — set up before any dynamic import so the global is
// always in place when the IIFE body executes.
const mockSendMessage = vi.fn().mockResolvedValue(undefined);

// Install browser global once; individual tests clear call history via beforeEach.
(globalThis as unknown as Record<string, unknown>).browser = {
  runtime: { sendMessage: mockSendMessage },
};

/** Seed document with enough text to satisfy Readability's charThreshold. */
function seedDocument(html: string) {
  document.body.innerHTML = html;
}

describe('snippet content-script', () => {
  beforeEach(() => {
    mockSendMessage.mockClear();
    // Reset modules so the IIFE re-runs on every dynamic import call.
    vi.resetModules();
    // Re-install the browser global (resetModules clears module registry only,
    // but let's keep globalThis consistent).
    (globalThis as unknown as Record<string, unknown>).browser = {
      runtime: { sendMessage: mockSendMessage },
    };
  });

  // ── Test 1: extractArticle returns an Extracted object ─────────────────────
  it('sends snippet-extracted message with extracted payload on success', async () => {
    const mockExtracted = {
      title: 'Hello',
      text: 'x'.repeat(300),
      byline: null,
      siteName: null,
      lang: 'en',
      excerpt: null,
    };

    vi.doMock('../../../../src/indexer/extract', () => ({
      extractArticle: vi.fn().mockReturnValue(mockExtracted),
    }));

    const { _ready } = await import('../../../../src/indexer/content-script/snippet');
    await _ready;

    expect(mockSendMessage).toHaveBeenCalledOnce();
    const [msg] = mockSendMessage.mock.calls[0] as [{ type: string; payload: unknown }];
    expect(msg.type).toBe('snippet-extracted');
    expect(msg.payload).toMatchObject({
      url: expect.any(String),
      extracted: mockExtracted,
    });
    expect((msg.payload as { error?: string }).error).toBeUndefined();
  });

  // ── Test 2: extractArticle returns null ────────────────────────────────────
  it('sends extracted: null when extractArticle returns null', async () => {
    vi.doMock('../../../../src/indexer/extract', () => ({
      extractArticle: vi.fn().mockReturnValue(null),
    }));

    const { _ready } = await import('../../../../src/indexer/content-script/snippet');
    await _ready;

    expect(mockSendMessage).toHaveBeenCalledOnce();
    const [msg] = mockSendMessage.mock.calls[0] as [{ type: string; payload: { extracted: unknown } }];
    expect(msg.type).toBe('snippet-extracted');
    expect(msg.payload.extracted).toBeNull();
    expect((msg.payload as { error?: string }).error).toBeUndefined();
  });

  // ── Test 3: extractArticle throws ─────────────────────────────────────────
  it('sends extracted: null + error string when extractArticle throws', async () => {
    vi.doMock('../../../../src/indexer/extract', () => ({
      extractArticle: vi.fn().mockImplementation(() => {
        throw new Error('boom');
      }),
    }));

    const { _ready } = await import('../../../../src/indexer/content-script/snippet');
    await _ready;

    expect(mockSendMessage).toHaveBeenCalledOnce();
    const [msg] = mockSendMessage.mock.calls[0] as [
      { type: string; payload: { extracted: unknown; error?: string } },
    ];
    expect(msg.type).toBe('snippet-extracted');
    expect(msg.payload.extracted).toBeNull();
    expect(msg.payload.error).toContain('boom');
  });

  // ── Test 4: IIFE runs exactly once on import ───────────────────────────────
  it('runs sendMessage exactly once on import (IIFE fires immediately)', async () => {
    // Stub document content so extractArticle has something to parse.
    seedDocument('<article><p>' + 'Lorem ipsum dolor sit amet. '.repeat(12) + '</p></article>');

    vi.doMock('../../../../src/indexer/extract', () => ({
      extractArticle: vi.fn().mockReturnValue({
        title: null,
        text: 'x'.repeat(300),
        byline: null,
        siteName: null,
        lang: null,
        excerpt: null,
      }),
    }));

    // sendMessage has NOT been called before the import
    expect(mockSendMessage).not.toHaveBeenCalled();

    const { _ready } = await import('../../../../src/indexer/content-script/snippet');
    await _ready;

    // Exactly once — the IIFE ran exactly one time during the import
    expect(mockSendMessage).toHaveBeenCalledOnce();
  });
});
