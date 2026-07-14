import type { Store, RpcClient } from './state.js';

export type KbInstalled = { uninstall: () => void };

const INPUT_TAGS = new Set(['INPUT', 'TEXTAREA']);

function isInInput(target: EventTarget | null): boolean {
  return target instanceof Element && INPUT_TAGS.has(target.tagName);
}

export function installKeyboard(root: HTMLElement, store: Store, rpc: RpcClient): KbInstalled {
  function onKeyDown(e: KeyboardEvent): void {
    const inInput = isInInput(e.target);
    const s = store.state();
    const key = e.key;
    const ctrl = e.ctrlKey || e.metaKey;
    const shift = e.shiftKey;

    // ↑ / ↓ — always intercept, even from input
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (s.results.length === 0) { e.preventDefault(); return; }
      const len = s.results.length;
      if (key === 'ArrowDown') {
        store.setHighlight((s.highlight + 1) % len);
      } else {
        store.setHighlight((s.highlight - 1 + len) % len);
      }
      e.preventDefault();
      return;
    }

    // Enter variants — always intercept if a result is highlighted
    if (key === 'Enter') {
      if (ctrl) {
        // Ctrl/Cmd+Enter: open selected/highlighted in background
        const ids = store.getSelectedOrHighlighted();
        if (ids.length > 0) {
          e.preventDefault();
          void rpc('open-in-background', ids).catch((err: unknown) => {
            console.error('[keyboard] open-in-background failed', err);
          });
        }
        return;
      }
      if (shift) {
        // Shift+Enter: force-navigate current tab
        const id = s.results[s.highlight]?.id;
        if (id) {
          e.preventDefault();
          void rpc('force-navigate', id).catch((err: unknown) => {
            console.error('[keyboard] force-navigate failed', err);
          });
        }
        return;
      }
      // Plain Enter: smart-open highlighted
      const id = s.results[s.highlight]?.id;
      if (id) {
        e.preventDefault();
        void rpc('smart-open', id).catch((err: unknown) => {
          console.error('[keyboard] smart-open failed', err);
        });
      }
      return;
    }

    // Esc — always intercept (priority chain)
    if (key === 'Escape') {
      e.preventDefault();
      if (s.overlay) {
        store.setOverlay(false);
      } else if (s.whyOpen !== null) {
        store.closeWhy();
      } else if (s.selected.size > 0) {
        store.clearSelection();
      } else if (s.query !== '') {
        store.setQuery('');
      }
      return;
    }

    // Keys below here are not intercepted when focus is in an input.
    if (inInput) return;

    // Space — toggle selection of highlighted row
    if (key === ' ') {
      const id = s.results[s.highlight]?.id;
      if (id) {
        e.preventDefault();
        store.toggleSelect(id);
      }
      return;
    }

    // ? — toggle overlay
    if (key === '?') {
      store.setOverlay(!s.overlay);
      return;
    }
  }

  function onClick(e: MouseEvent): void {
    const target = e.target as Element | null;
    if (!target) return;

    // Don't intercept overlay or its children
    if (target.closest('#overlay')) return;

    // Overlay close button
    if (target.id === 'overlay-close' || target.closest('#overlay-close')) {
      store.setOverlay(false);
      return;
    }

    // .why button — T13 will handle; skip here
    if (target.classList.contains('why') || target.closest('.why')) return;

    // .result or .dominant row
    const row = target.closest<HTMLElement>('.result, .dominant');
    if (row) {
      const id = row.dataset['resultId'];
      if (id) {
        e.preventDefault();
        void rpc('smart-open', id).catch((err: unknown) => {
          console.error('[keyboard] click smart-open failed', err);
        });
      }
    }
  }

  root.addEventListener('keydown', onKeyDown);
  root.addEventListener('click', onClick);

  return {
    uninstall() {
      root.removeEventListener('keydown', onKeyDown);
      root.removeEventListener('click', onClick);
    },
  };
}
