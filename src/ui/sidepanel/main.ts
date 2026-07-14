import { rpc } from '../shared/rpc.js';
import { browser } from '../../platform/index.js';

interface SimilarItem {
  id: string;
  title: string;
  url: string;
  score: number;
}

let currentUrl: string | null = null;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderItems(listEl: HTMLElement, similarItems: SimilarItem[]): void {
  if (similarItems.length === 0) {
    listEl.innerHTML = '<li class="empty">No similar pages found.</li>';
    return;
  }
  listEl.innerHTML = '';
  for (const item of similarItems) {
    const li = document.createElement('li');
    li.className = 'result-row';
    li.tabIndex = 0;
    li.dataset['url'] = item.url;
    li.innerHTML =
      `<span class="result-title">${escapeHtml(item.title)}</span>` +
      `<span class="result-url">${escapeHtml(item.url)}</span>`;
    li.addEventListener('click', () => {
      void browser.tabs.create({ url: item.url });
    });
    li.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter') void browser.tabs.create({ url: item.url });
    });
    listEl.appendChild(li);
  }
}

async function fetchAndRender(): Promise<void> {
  const listEl = document.getElementById('similar-list')!;

  if (!currentUrl) {
    listEl.innerHTML = '<li class="empty">No page context yet.</li>';
    return;
  }

  try {
    const result = await rpc<{ items: SimilarItem[] }>('sidebar-similar', currentUrl);
    renderItems(listEl, result.items);
  } catch (err) {
    listEl.innerHTML = `<li class="error">${escapeHtml(String(err))}</li>`;
  }
}

async function boot(): Promise<void> {
  try {
    const ctx = await rpc<{ url: string | null }>('sidebar-context-get');
    currentUrl = ctx.url;
  } catch {
    currentUrl = null;
  }

  await fetchAndRender();

  browser.runtime.onMessage.addListener((msg: unknown) => {
    if (
      typeof msg === 'object' &&
      msg !== null &&
      (msg as Record<string, unknown>)['type'] === 'sidebar-context-changed'
    ) {
      currentUrl = (msg as Record<string, unknown>)['url'] as string | null;
      void fetchAndRender();
    }
    return false;
  });
}

void boot();
