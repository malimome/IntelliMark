export interface RefinePillHandle {
  show(): void;
  hide(): void;
  isVisible(): boolean;
  destroy(): void;
}

export function mountRefinePill(root: HTMLElement, onApply: () => void): RefinePillHandle {
  const btn = document.createElement('button');
  btn.className = 'refine-pill';
  btn.textContent = '✨ Refine order available';
  btn.hidden = true;

  btn.addEventListener('click', () => {
    btn.hidden = true;
    onApply();
  });

  root.appendChild(btn);

  return {
    show(): void { btn.hidden = false; },
    hide(): void { btn.hidden = true; },
    isVisible(): boolean { return !btn.hidden; },
    destroy(): void { btn.remove(); },
  };
}
