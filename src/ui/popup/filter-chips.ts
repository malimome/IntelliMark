import { parseFilters } from '../../query/filters.js';
import { rewriteQuery } from '../../query/rewrite.js';
import type { Store, RpcClient } from './state.js';

export type FilterChipsInstalled = { unmount: () => void };

const CACHE_TTL_MS = 60_000;

// Module-level caches (survive across remounts within the same page load).
let domainCache: { data: string[]; expiresAt: number } | null = null;
let folderCache: { data: string[]; expiresAt: number } | null = null;

/** Reset caches — intended for use in tests only. */
export function _resetCachesForTest(): void {
  domainCache = null;
  folderCache = null;
}

// ─── helpers ──────────────────────────────────────────────────────────────────

function msToIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Split a raw query into tokens preserving quoted phrases. */
function splitTokens(q: string): string[] {
  const tokens: string[] = [];
  const re = /"[^"]*"|[^\s]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q)) !== null) tokens.push(m[0]);
  return tokens;
}

/** Remove the first token that matches `tokenLower` (case-insensitive). */
function removeToken(query: string, tokenLower: string): string {
  const tokens = splitTokens(query);
  let removed = false;
  return tokens
    .filter(t => {
      if (!removed && t.toLowerCase() === tokenLower) { removed = true; return false; }
      return true;
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Remove the first occurrence of a phrase (case-insensitive) and collapse whitespace. */
function removePhrase(query: string, phrase: string): string {
  return query
    .replace(new RegExp(escapeRegExp(phrase), 'i'), '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Return the token at/around the caret position together with its span in `val`. */
function tokenAtCaret(val: string, caret: number): { token: string; start: number; end: number } {
  const before = val.lastIndexOf(' ', caret - 1);
  const start = before === -1 ? 0 : before + 1;
  const after = val.indexOf(' ', caret);
  const end = after === -1 ? val.length : after;
  return { token: val.slice(start, end), start, end };
}

// ─── autocomplete internal state ──────────────────────────────────────────────

type AcState = {
  kind: 'site' | 'in';
  items: string[];
  highlight: number;
  tokenStart: number;
  tokenEnd: number;
};

// ─── public API ───────────────────────────────────────────────────────────────

export function installFilterChips(deps: {
  chipsRoot: HTMLElement;
  autocompleteRoot: HTMLElement;
  input: HTMLInputElement;
  store: Store;
  rpc: RpcClient;
}): FilterChipsInstalled {
  const { chipsRoot, autocompleteRoot, input, store, rpc } = deps;
  let acState: AcState | null = null;
  let lastQuery = '';

  // ── chip rendering ──────────────────────────────────────────────────────────

  function makeChip(kind: string, value: string, label: string): HTMLElement {
    const span = document.createElement('span');
    span.className = 'chip';
    span.dataset['kind'] = kind;
    span.dataset['value'] = value;

    const labelEl = document.createElement('span');
    labelEl.className = 'chip-label';
    labelEl.textContent = label;

    const btn = document.createElement('button');
    btn.className = 'chip-remove';
    btn.setAttribute('aria-label', 'Remove filter');
    btn.textContent = '×';

    span.appendChild(labelEl);
    span.appendChild(btn);
    return span;
  }

  function renderChips(): void {
    const q = store.state().query;
    if (!q.trim()) { chipsRoot.innerHTML = ''; return; }

    const { normalized } = rewriteQuery(q);
    const pf = parseFilters(normalized);

    chipsRoot.innerHTML = '';

    for (const s of pf.site ?? []) {
      chipsRoot.appendChild(makeChip('site', s, `site:${s}`));
    }
    for (const f of pf.folder ?? []) {
      chipsRoot.appendChild(makeChip('in', f, `in:${f}`));
    }
    for (const t of pf.tags ?? []) {
      chipsRoot.appendChild(makeChip('tag', t, `tag:${t}`));
    }

    const srcLabel: Record<string, string> = {
      tab: '@tabs',
      bookmark: '@bookmarks',
      history: '@history',
    };
    for (const src of pf.sources ?? []) {
      chipsRoot.appendChild(makeChip('source', src, srcLabel[src] ?? `@${src}`));
    }

    if (pf.timePhrase) {
      chipsRoot.appendChild(makeChip('timePhrase', pf.timePhrase, pf.timePhrase));
    } else {
      if (pf.before !== undefined) {
        const d = msToIsoDate(pf.before);
        chipsRoot.appendChild(makeChip('before', d, `before:${d}`));
      }
      if (pf.after !== undefined) {
        const d = msToIsoDate(pf.after);
        chipsRoot.appendChild(makeChip('after', d, `after:${d}`));
      }
    }
  }

  function handleChipRemove(chip: HTMLElement): void {
    const kind = chip.dataset['kind']!;
    const value = chip.dataset['value']!;
    const q = store.state().query;
    let newQ: string;

    if (kind === 'timePhrase') {
      newQ = removePhrase(q, value);
    } else if (kind === 'source') {
      const tok: Record<string, string> = { tab: '@tabs', bookmark: '@bookmarks', history: '@history' };
      newQ = removeToken(q, tok[value] ?? `@${value}`);
    } else {
      // site, in, tag, before, after
      newQ = removeToken(q, `${kind === 'in' ? 'in' : kind}:${value}`);
    }

    store.setQuery(newQ);
    input.focus();
  }

  // ── autocomplete ────────────────────────────────────────────────────────────

  function hideAc(): void {
    acState = null;
    autocompleteRoot.hidden = true;
    autocompleteRoot.innerHTML = '';
  }

  function renderAc(): void {
    if (!acState || acState.items.length === 0) { hideAc(); return; }

    autocompleteRoot.hidden = false;
    autocompleteRoot.innerHTML = '';

    const ul = document.createElement('ul');
    ul.className = 'ac-list';

    const visible = acState.items.slice(0, 8);
    for (let i = 0; i < visible.length; i++) {
      const li = document.createElement('li');
      li.className = 'ac-item' + (i === acState.highlight ? ' ac-highlight' : '');
      li.dataset['value'] = visible[i];
      li.dataset['index'] = String(i);
      li.textContent = visible[i];
      ul.appendChild(li);
    }

    autocompleteRoot.appendChild(ul);
  }

  function applyAcItem(item: string): void {
    if (!acState) return;
    const { kind, tokenStart, tokenEnd } = acState;
    const prefix = kind === 'site' ? 'site:' : 'in:';
    const val = input.value;
    const newVal = val.slice(0, tokenStart) + prefix + item + val.slice(tokenEnd);
    input.value = newVal;
    const newCaret = tokenStart + prefix.length + item.length;
    input.setSelectionRange(newCaret, newCaret);
    store.setQuery(newVal);
    // Re-apply caret after store notify may re-sync the input value.
    input.setSelectionRange(newCaret, newCaret);
    hideAc();
  }

  async function triggerAc(): Promise<void> {
    const val = input.value;
    const caret = input.selectionStart ?? val.length;
    const { token, start, end } = tokenAtCaret(val, caret);
    const lower = token.toLowerCase();

    let kind: 'site' | 'in';
    let partial: string;

    if (lower.startsWith('site:')) {
      kind = 'site';
      partial = lower.slice(5);
    } else if (lower.startsWith('in:')) {
      kind = 'in';
      partial = lower.slice(3);
    } else if (lower.startsWith('tag:')) {
      hideAc(); // Phase 4 stub
      return;
    } else {
      hideAc();
      return;
    }

    const now = Date.now();
    let all: string[];

    if (kind === 'site') {
      if (domainCache && domainCache.expiresAt > now) {
        all = domainCache.data;
      } else {
        all = await rpc('top-domains', 20);
        domainCache = { data: all, expiresAt: now + CACHE_TTL_MS };
      }
    } else {
      if (folderCache && folderCache.expiresAt > now) {
        all = folderCache.data;
      } else {
        all = await rpc('top-folders', 20);
        folderCache = { data: all, expiresAt: now + CACHE_TTL_MS };
      }
    }

    const p = partial.toLowerCase();
    const prefix = all.filter(x => x.toLowerCase().startsWith(p));
    const rest = all.filter(x => !x.toLowerCase().startsWith(p) && x.toLowerCase().includes(p));
    const items = [...prefix, ...rest].slice(0, 8);

    if (items.length === 0) { hideAc(); return; }

    acState = { kind, items, highlight: 0, tokenStart: start, tokenEnd: end };
    renderAc();
  }

  // ── event handlers ──────────────────────────────────────────────────────────

  function onStoreChange(): void {
    const q = store.state().query;
    if (q === lastQuery) return;
    lastQuery = q;
    renderChips();
  }

  function onChipsClick(e: MouseEvent): void {
    const target = e.target as Element | null;
    if (!target) return;
    if (target.classList.contains('chip-remove')) {
      const chip = target.closest<HTMLElement>('.chip');
      if (chip) handleChipRemove(chip);
    }
  }

  function onInputInput(): void {
    void triggerAc();
  }

  function onInputKeydown(e: KeyboardEvent): void {
    if (!acState) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      acState.highlight = (acState.highlight + 1) % Math.min(acState.items.length, 8);
      renderAc();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const count = Math.min(acState.items.length, 8);
      acState.highlight = (acState.highlight - 1 + count) % count;
      renderAc();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const item = acState.items[acState.highlight];
      if (item !== undefined) applyAcItem(item);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      hideAc();
    }
  }

  function onAcClick(e: MouseEvent): void {
    const target = e.target as Element | null;
    if (!target) return;
    const li = target.closest<HTMLElement>('.ac-item');
    if (li?.dataset['value']) applyAcItem(li.dataset['value']);
  }

  // ── wire up ─────────────────────────────────────────────────────────────────

  const unsub = store.subscribe(onStoreChange);
  chipsRoot.addEventListener('click', onChipsClick);
  input.addEventListener('input', onInputInput);
  input.addEventListener('keydown', onInputKeydown);
  autocompleteRoot.addEventListener('click', onAcClick);

  // Initial render.
  onStoreChange();

  return {
    unmount() {
      unsub();
      chipsRoot.removeEventListener('click', onChipsClick);
      input.removeEventListener('input', onInputInput);
      input.removeEventListener('keydown', onInputKeydown);
      autocompleteRoot.removeEventListener('click', onAcClick);
      hideAc();
      chipsRoot.innerHTML = '';
    },
  };
}
