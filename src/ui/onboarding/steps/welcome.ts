import type { StepDeps, StepMounted } from './types.js';

export function mountWelcome(root: HTMLElement, deps: StepDeps): StepMounted {
  root.innerHTML = `
    <h1>Welcome to IntelliMark</h1>
    <p>IntelliMark searches your bookmarks, open tabs, and browsing history with local, semantic understanding. No cloud. No sign-in. Let's set it up in under a minute.</p>
    <div class="step-actions">
      <button class="primary" id="welcome-continue">Continue</button>
    </div>
  `;

  const btn = root.querySelector<HTMLButtonElement>('#welcome-continue')!;
  const onClick = () => deps.onNext();
  btn.addEventListener('click', onClick);

  return {
    unmount() {
      btn.removeEventListener('click', onClick);
    },
  };
}
