import type { RankedResult } from '../../query/engine.js';
import type { Store } from './state.js';
import { escapeHtml } from './escape.js';

export type MountedResultList = { unmount: () => void };

function prettyUrl(url: string): string {
  try {
    const u = new URL(url);
    const full = u.host + u.pathname;
    return full.length > 60 ? full.slice(0, 59) + '…' : full;
  } catch {
    return url.length > 60 ? url.slice(0, 59) + '…' : url;
  }
}

function renderResult(r: RankedResult): string {
  return `<div class="title">${escapeHtml(r.title)}</div>` +
    `<div class="url">${escapeHtml(prettyUrl(r.url))}</div>` +
    `<button class="why" data-result-id="${escapeHtml(r.id)}" aria-label="Why">ⓘ</button>`;
}

function renderDominant(r: RankedResult): string {
  return `<div class="dominant" data-result-index="0" data-result-id="${escapeHtml(r.id)}">${renderResult(r)}</div>`;
}

type Source = 'tab' | 'bookmark' | 'history';

const SOURCE_ORDER: Source[] = ['tab', 'bookmark', 'history'];
const SOURCE_LABEL: Record<Source, string> = { tab: 'Tabs', bookmark: 'Bookmarks', history: 'History' };

function renderSections(results: RankedResult[], startIndex: number): string {
  const buckets = new Map<Source, Array<{ r: RankedResult; idx: number }>>();
  for (const src of SOURCE_ORDER) buckets.set(src, []);

  results.forEach((r, i) => {
    const src = r.source as Source;
    if (SOURCE_ORDER.includes(src)) {
      buckets.get(src)!.push({ r, idx: startIndex + i });
    }
  });

  return SOURCE_ORDER.map((src) => {
    const items = buckets.get(src)!;
    if (items.length === 0) return '';
    const rows = items.map(({ r, idx }) =>
      `<li class="result" data-result-index="${idx}" data-result-id="${escapeHtml(r.id)}" data-source="${src}">` +
      renderResult(r) +
      `</li>`
    ).join('');
    return `<section class="results-group" data-source="${src}">` +
      `<h2>${SOURCE_LABEL[src]} <span class="count">${items.length}</span></h2>` +
      `<ul>${rows}</ul>` +
      `</section>`;
  }).join('');
}

export function mountResultList(root: HTMLElement, store: Store): MountedResultList {
  let lastResults: RankedResult[] = [];

  function render(): void {
    const s = store.state();

    // Empty query hint
    if (s.query.trim() === '' && s.results.length === 0) {
      root.innerHTML = '<div class="hint">Type to search — @tabs, site:, in:, before:, after:</div>';
      lastResults = [];
      return;
    }

    // Loading with no results yet and no cached results — show spinner
    if (s.loading && s.results.length === 0 && lastResults.length === 0) {
      root.innerHTML = '<div class="loading">Searching…</div>';
      return;
    }

    const results = s.results.length > 0 ? s.results : lastResults;

    // Below-floor / no results
    if (!s.loading && results.length === 0 && !s.error) {
      root.innerHTML = '<div class="empty">No confident matches. Try fewer words or <code>@history</code>.</div>';
      return;
    }

    if (results.length === 0) return;

    lastResults = results;

    // Dominant-top rule
    const isDominant = results.length >= 1 && results[0].score > 2 * (results[1]?.score ?? 0);

    let html = '';
    if (isDominant) {
      html += renderDominant(results[0]);
      html += renderSections(results.slice(1), 1);
    } else {
      html += renderSections(results, 0);
    }

    root.innerHTML = html;

    // Apply highlight and selection classes.
    const highlighted = root.querySelector<HTMLElement>(`[data-result-index="${s.highlight}"]`);
    if (highlighted) highlighted.classList.add('is-highlight');
    for (const id of s.selected) {
      const el = root.querySelector<HTMLElement>(`[data-result-id="${CSS.escape(id)}"]`);
      if (el) el.classList.add('is-selected');
    }
  }

  const unsub = store.subscribe(render);
  render();

  return {
    unmount() {
      unsub();
      root.innerHTML = '';
    },
  };
}
