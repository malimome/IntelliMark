import { CONFIG } from '../../../shared/config.js';
import type { StepDeps, StepMounted } from './types.js';

const PERMISSIONS = ['Bookmarks', 'Tabs', 'History', 'Storage', 'Alarms', 'Scripting'];

export function mountPermissions(root: HTMLElement, deps: StepDeps): StepMounted {
  const listItems = PERMISSIONS.map((p) => `<li>${p}</li>`).join('');

  root.innerHTML = `
    <h1>Permissions &amp; Model</h1>
    <p>IntelliMark uses these built-in browser permissions:</p>
    <ul>${listItems}</ul>
    <p class="note">Snippet capture is opt-in and available later in Options.</p>
    <p>Model runs on your device (<code>${CONFIG.MODEL_ID}</code>).</p>
    <div class="step-actions">
      <button class="primary" id="permissions-continue">Continue</button>
    </div>
  `;

  const btn = root.querySelector<HTMLButtonElement>('#permissions-continue')!;
  const onClick = () => deps.onNext();
  btn.addEventListener('click', onClick);

  return {
    unmount() {
      btn.removeEventListener('click', onClick);
    },
  };
}
