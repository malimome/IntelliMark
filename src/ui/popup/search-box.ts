import type { Store } from './state.js';

export class SearchBox {
  readonly input: HTMLInputElement;
  private unsub: (() => void) | undefined;

  constructor(
    private readonly store: Store,
    container: HTMLElement,
  ) {
    this.input = document.createElement('input');
    this.input.type = 'search';
    this.input.placeholder = 'Search bookmarks, tabs, history…';
    this.input.autocomplete = 'off';
    this.input.spellcheck = false;
    container.appendChild(this.input);

    this.input.addEventListener('input', () => {
      store.setQuery(this.input.value);
    });

    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.input.value = '';
        store.setQuery('');
      }
    });

    // Keep input value in sync with external state changes.
    this.unsub = store.subscribe(() => {
      const q = store.state().query;
      if (this.input.value !== q) this.input.value = q;
    });
  }

  destroy(): void {
    this.unsub?.();
    this.unsub = undefined;
  }
}
