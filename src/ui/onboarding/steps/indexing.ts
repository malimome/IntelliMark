import type { StepDeps, StepMounted } from './types.js';

const POLL_INTERVAL_MS = 1500;
const CONTINUE_AFTER_MS = 5000;
const CONTINUE_ALWAYS_AFTER_MS = 2000;
const TOP_DOMAINS_N = 5;

export function mountIndexing(root: HTMLElement, deps: StepDeps): StepMounted {
  let pollId: ReturnType<typeof setInterval> | null = null;
  let aborted = false;

  function clearPoll() {
    if (pollId !== null) {
      clearInterval(pollId);
      pollId = null;
    }
  }

  function renderFallback(err: unknown) {
    if (aborted) return;
    console.error('[indexing] RPC error during mount:', err);
    root.innerHTML = `
      <h1>Index Your Library</h1>
      <p class="error">Something went wrong. Please retry or skip for now.</p>
      <div class="step-actions">
        <button class="primary" id="indexing-retry">Retry</button>
        <button class="secondary" id="indexing-skip-error">Skip</button>
      </div>
    `;
    root.querySelector('#indexing-retry')?.addEventListener('click', () => loadAndRender());
    root.querySelector('#indexing-skip-error')?.addEventListener('click', () => {
      (deps.onSkip ?? deps.onNext)();
    });
  }

  function loadAndRender() {
    (async () => {
      const count = await deps.rpc('wizard-bookmark-count');
      if (aborted) return;

      const estimateText = count > 0
        ? `<p>Estimated time to index: ~${Math.ceil((count / 8) * 0.4)}s</p>`
        : '<p>Ready to index your library.</p>';

      root.innerHTML = `
        <h1>Index Your Library</h1>
        ${estimateText}
        <p class="note">Content capture is available later in Options.</p>
        <div class="step-actions">
          <button class="primary" id="indexing-start">Start indexing</button>
          <button class="secondary" id="indexing-skip">Skip</button>
        </div>
        <p class="progress-status" id="indexing-progress"></p>
      `;

      const startBtn = root.querySelector<HTMLButtonElement>('#indexing-start')!;
      const skipBtn = root.querySelector<HTMLButtonElement>('#indexing-skip')!;
      const progressEl = root.querySelector<HTMLElement>('#indexing-progress')!;

      const onSkip = () => {
        clearPoll();
        deps.onSkip?.();
      };

      const onStart = async () => {
        startBtn.disabled = true;
        skipBtn.disabled = true;
        progressEl.textContent = 'Starting…';

        await deps.rpc('wizard-start-index');
        if (aborted) return;

        let prevCount = -1;
        let stablePolls = 0;
        let continueBtn: HTMLButtonElement | null = null;

        const showContinue = () => {
          if (continueBtn) return;
          continueBtn = document.createElement('button');
          continueBtn.className = 'primary';
          continueBtn.textContent = 'Continue';
          continueBtn.addEventListener('click', () => {
            clearPoll();
            deps.onNext();
          });
          root.querySelector('.step-actions')?.appendChild(continueBtn);
        };

        // Always show "Continue anyway" after 2s
        setTimeout(() => {
          if (!aborted) showContinue();
        }, CONTINUE_ALWAYS_AFTER_MS);

        // Auto-enable continue after 5s
        setTimeout(() => {
          if (!aborted) showContinue();
        }, CONTINUE_AFTER_MS);

        pollId = setInterval(async () => {
          if (aborted) { clearPoll(); return; }
          const domains = await deps.rpc('top-domains', TOP_DOMAINS_N);
          if (aborted) { clearPoll(); return; }
          const n = domains.length;
          progressEl.textContent = `Progress: ${n} domain${n !== 1 ? 's' : ''} indexed…`;

          if (n === prevCount) {
            stablePolls++;
            if (stablePolls >= 2) { clearPoll(); showContinue(); }
          } else {
            stablePolls = 0;
            prevCount = n;
          }
        }, POLL_INTERVAL_MS);
      };

      startBtn.addEventListener('click', onStart);
      skipBtn.addEventListener('click', onSkip);
    })().catch(renderFallback);
  }

  loadAndRender();

  return {
    unmount() {
      aborted = true;
      clearPoll();
    },
  };
}
