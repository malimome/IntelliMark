import type { Store } from './state.js';

export type WhyMounted = { unmount: () => void };

export function mountWhyPanel(root: HTMLElement, store: Store): WhyMounted {
  let docClickHandler: ((e: MouseEvent) => void) | null = null;

  function removeDocClickHandler(): void {
    if (docClickHandler) {
      document.removeEventListener('click', docClickHandler);
      docClickHandler = null;
    }
  }

  function render(): void {
    const s = store.state();

    if (!s.whyOpen) {
      root.innerHTML = '';
      removeDocClickHandler();
      return;
    }

    const result = s.results.find(r => r.id === s.whyOpen);
    if (!result) {
      store.closeWhy();
      return;
    }

    const topFactors = (Object.entries(result.factors) as [string, number][])
      .filter(([, v]) => v > 0)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 3);

    const li = topFactors.map(([name, v]) =>
      `<li><span class="factor-name">${name}</span> <span class="factor-value">${v.toPrecision(2)}</span></li>`,
    ).join('');

    root.innerHTML =
      `<div class="why-popover" role="dialog" aria-label="Why">` +
      `<button class="why-close" aria-label="Close">×</button>` +
      `<ul>${li}</ul>` +
      `</div>`;

    root.querySelector('.why-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      store.closeWhy();
    });

    // Register outside-click handler (click that lands outside root closes panel)
    removeDocClickHandler();
    docClickHandler = (e: MouseEvent) => {
      if (root.contains(e.target as Node)) return;
      store.closeWhy();
    };
    document.addEventListener('click', docClickHandler);
  }

  const unsub = store.subscribe(render);
  render();

  return {
    unmount() {
      unsub();
      root.innerHTML = '';
      removeDocClickHandler();
    },
  };
}
