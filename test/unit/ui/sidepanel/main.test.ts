// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─── mocks ────────────────────────────────────────────────────────────────────

const mockRpc = vi.fn();
const mockTabsCreate = vi.fn(async () => ({}));
const mockAddListener = vi.fn();

vi.mock('../../../../src/ui/shared/rpc.js', () => ({ rpc: mockRpc }));
vi.mock('../../../../src/platform/index.js', () => ({
  browser: {
    tabs: { create: mockTabsCreate },
    runtime: { onMessage: { addListener: mockAddListener } },
  },
}));

// ─── helpers ──────────────────────────────────────────────────────────────────

function setHtmlFixture(): void {
  document.body.innerHTML = `
    <main id="app">
      <section id="similar-section">
        <h2>Similar to current page</h2>
        <ul id="similar-list"></ul>
      </section>
    </main>
  `;
}

/** Flush microtasks so async boot() resolves. */
async function flush(n = 10): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve();
}

// ─── tests ────────────────────────────────────────────────────────────────────

describe('sidepanel main — boot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    setHtmlFixture();
  });

  it('renders "No page context yet." when sidebar-context-get returns null', async () => {
    mockRpc.mockImplementation(async (method: string) => {
      if (method === 'sidebar-context-get') return { url: null };
      if (method === 'sidebar-similar') return { items: [] };
      return {};
    });

    await import('../../../../src/ui/sidepanel/main.js');
    await flush();

    const listEl = document.getElementById('similar-list')!;
    expect(listEl.textContent).toContain('No page context yet');
  });

  it('renders similar items when context URL is set', async () => {
    mockRpc.mockImplementation(async (method: string) => {
      if (method === 'sidebar-context-get') return { url: 'https://example.com/' };
      if (method === 'sidebar-similar') {
        return {
          items: [
            { id: 'a', title: 'Alpha Page', url: 'https://alpha.com/', score: 0.9 },
            { id: 'b', title: 'Beta Page', url: 'https://beta.com/', score: 0.7 },
          ],
        };
      }
      return {};
    });

    await import('../../../../src/ui/sidepanel/main.js');
    await flush();

    const listEl = document.getElementById('similar-list')!;
    expect(listEl.querySelectorAll('.result-row').length).toBe(2);
    expect(listEl.textContent).toContain('Alpha Page');
    expect(listEl.textContent).toContain('Beta Page');
  });

  it('renders "No similar pages found." when similar returns empty list', async () => {
    mockRpc.mockImplementation(async (method: string) => {
      if (method === 'sidebar-context-get') return { url: 'https://example.com/' };
      if (method === 'sidebar-similar') return { items: [] };
      return {};
    });

    await import('../../../../src/ui/sidepanel/main.js');
    await flush();

    const listEl = document.getElementById('similar-list')!;
    expect(listEl.textContent).toContain('No similar pages found');
  });

  it('registers an onMessage listener during boot', async () => {
    mockRpc.mockResolvedValue({ url: null });

    await import('../../../../src/ui/sidepanel/main.js');
    await flush();

    expect(mockAddListener).toHaveBeenCalled();
  });

  it('opening a result row calls browser.tabs.create', async () => {
    mockRpc.mockImplementation(async (method: string) => {
      if (method === 'sidebar-context-get') return { url: 'https://example.com/' };
      if (method === 'sidebar-similar') {
        return { items: [{ id: 'a', title: 'Alpha', url: 'https://alpha.com/', score: 0.9 }] };
      }
      return {};
    });

    await import('../../../../src/ui/sidepanel/main.js');
    await flush();

    const row = document.querySelector<HTMLElement>('.result-row')!;
    row.click();
    await flush(4);

    expect(mockTabsCreate).toHaveBeenCalledWith({ url: 'https://alpha.com/' });
  });
});
