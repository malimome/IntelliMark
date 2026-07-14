import { browser } from '../../../platform/index.js';
import type { StepDeps, StepMounted } from './types.js';

const SHORTCUT_OPTIONS = ['Alt+B', 'Alt+M', 'Ctrl+Shift+B'];
const COMMAND_NAME = '_execute_action';

export function mountShortcut(root: HTMLElement, deps: StepDeps): StepMounted {
  const allOptions = [...SHORTCUT_OPTIONS, 'None'];

  const buttonGrid = allOptions
    .map((s) => `<button class="shortcut-btn${s === 'None' ? ' none-btn' : ''}" data-shortcut="${s}">${s}</button>`)
    .join('');

  root.innerHTML = `
    <h1>Set a Keyboard Shortcut</h1>
    <p>Pick a shortcut to open IntelliMark from anywhere:</p>
    <div class="shortcut-grid">${buttonGrid}</div>
    <p class="note" id="shortcut-note"></p>
    <div class="step-actions">
      <button class="primary" id="shortcut-finish">Finish</button>
    </div>
  `;

  const finishBtn = root.querySelector<HTMLButtonElement>('#shortcut-finish')!;
  const noteEl = root.querySelector<HTMLElement>('#shortcut-note')!;

  // Read current shortcut and pre-select if it matches an option
  void (async () => {
    try {
      const commands = await browser.commands.getAll();
      const current = commands.find((c) => c.name === COMMAND_NAME)?.shortcut ?? '';
      if (current && allOptions.includes(current)) {
        selectShortcut(current);
      }
    } catch {
      // ignore — shortcut reading is best-effort
    }
  })();

  function selectShortcut(shortcut: string) {
    root.querySelectorAll<HTMLButtonElement>('.shortcut-btn').forEach((btn) => {
      btn.classList.toggle('selected', btn.dataset['shortcut'] === shortcut);
    });
  }

  const onShortcutClick = (e: MouseEvent) => {
    const btn = (e.target as Element).closest<HTMLButtonElement>('.shortcut-btn');
    if (!btn) return;
    const shortcut = btn.dataset['shortcut'] ?? '';
    selectShortcut(shortcut);

    if (shortcut === 'None') {
      noteEl.textContent = 'No shortcut set.';
      return;
    }

    browser.commands.update({ name: COMMAND_NAME, shortcut }).then(() => {
      noteEl.textContent = `Shortcut set to ${shortcut}.`;
    }).catch((err: unknown) => {
      noteEl.textContent = `Could not set shortcut: ${err instanceof Error ? err.message : String(err)}`;
    });
  };

  const grid = root.querySelector<HTMLElement>('.shortcut-grid')!;
  grid.addEventListener('click', onShortcutClick);

  const onFinish = () => deps.onFinish?.();
  finishBtn.addEventListener('click', onFinish);

  return {
    unmount() {
      grid.removeEventListener('click', onShortcutClick);
      finishBtn.removeEventListener('click', onFinish);
    },
  };
}
