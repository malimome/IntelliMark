import type { RpcMethodMap } from '../../../shared/rpc-protocol.js';
import { browser } from '../../../platform/index.js';

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

type CrawlProgress = RpcMethodMap['crawl-progress']['result'];

const PERMISSION_MSG =
  'Snippet capture needs permission to read page contents. Please try again and click Allow.';

export function mountSnippets(root: HTMLElement, rpc: RpcClient): { unmount: () => void } {
  const container = document.createElement('div');
  container.className = 'snippets-container';

  // -- Master toggle
  const masterRow = document.createElement('div');
  masterRow.className = 'field';
  const masterLabel = document.createElement('label');
  const masterCb = document.createElement('input');
  masterCb.type = 'checkbox';
  masterCb.disabled = true;
  masterCb.dataset.role = 'master';
  masterLabel.appendChild(masterCb);
  masterLabel.appendChild(document.createTextNode(' Enable snippet capture'));
  masterRow.appendChild(masterLabel);

  // -- Inline error
  const errorEl = document.createElement('p');
  errorEl.className = 'snippets-error';
  errorEl.style.display = 'none';
  masterRow.appendChild(errorEl);

  container.appendChild(masterRow);

  // -- Opportunistic sub-toggle
  const oppoRow = document.createElement('div');
  oppoRow.className = 'field snippets-sub';
  const oppoLabel = document.createElement('label');
  const oppoCb = document.createElement('input');
  oppoCb.type = 'checkbox';
  oppoCb.disabled = true;
  oppoCb.dataset.role = 'opportunistic';
  oppoLabel.appendChild(oppoCb);
  oppoLabel.appendChild(document.createTextNode(' Opportunistic capture (when browsing)'));
  oppoRow.appendChild(oppoLabel);
  container.appendChild(oppoRow);

  // -- Status readout
  const statusEl = document.createElement('p');
  statusEl.className = 'snippets-status';
  statusEl.textContent = 'Loading…';
  container.appendChild(statusEl);

  // -- Crawl controls
  const crawlRow = document.createElement('div');
  crawlRow.className = 'crawl-controls';
  const startBtn = document.createElement('button');
  startBtn.textContent = 'Start bulk crawl';
  startBtn.dataset.role = 'crawl-start';
  const pauseBtn = document.createElement('button');
  pauseBtn.textContent = 'Pause';
  pauseBtn.dataset.role = 'crawl-pause';
  pauseBtn.style.display = 'none';
  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = 'Cancel';
  cancelBtn.dataset.role = 'crawl-cancel';
  cancelBtn.style.display = 'none';
  crawlRow.appendChild(startBtn);
  crawlRow.appendChild(pauseBtn);
  crawlRow.appendChild(cancelBtn);
  container.appendChild(crawlRow);

  // -- Progress bar
  const progressWrap = document.createElement('div');
  progressWrap.className = 'crawl-progress-wrap';
  progressWrap.style.display = 'none';
  const progressBar = document.createElement('progress');
  progressBar.className = 'crawl-progress-bar';
  progressBar.value = 0;
  progressBar.max = 100;
  const progressText = document.createElement('span');
  progressText.className = 'crawl-progress-text';
  progressWrap.appendChild(progressBar);
  progressWrap.appendChild(progressText);
  container.appendChild(progressWrap);

  root.appendChild(container);

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function showError(msg: string): void {
    errorEl.textContent = msg;
    errorEl.style.display = '';
  }

  function hideError(): void {
    errorEl.style.display = 'none';
  }

  function applyProgress(p: CrawlProgress): void {
    const running = p.state === 'running';
    const active = p.state === 'running' || p.state === 'paused';
    startBtn.style.display = active ? 'none' : '';
    pauseBtn.style.display = running ? '' : 'none';
    cancelBtn.style.display = active ? '' : 'none';
    if (p.total > 0) {
      progressWrap.style.display = '';
      progressBar.value = p.done + p.failed;
      progressBar.max = p.total;
      progressText.textContent = `${p.done} of ${p.total} done, ${p.failed} failed`;
    } else if (!active) {
      progressWrap.style.display = 'none';
    }
  }

  function applyStatus(s: { enabled: boolean; opportunistic: boolean; total: number; unfetchable: number }): void {
    masterCb.checked = s.enabled;
    masterCb.disabled = false;
    oppoCb.checked = s.opportunistic;
    oppoCb.disabled = !s.enabled;
    statusEl.textContent = `${s.total} snippets indexed, ${s.unfetchable} unfetchable`;
  }

  // ---------------------------------------------------------------------------
  // Polling
  // ---------------------------------------------------------------------------

  let pollId: ReturnType<typeof setInterval> | null = null;

  function startPoll(): void {
    if (pollId !== null) return;
    pollId = setInterval(async () => {
      const p = await rpc('crawl-progress');
      applyProgress(p);
      if (p.state !== 'running') stopPoll();
    }, 2000);
  }

  function stopPoll(): void {
    if (pollId !== null) {
      clearInterval(pollId);
      pollId = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Initial load
  // ---------------------------------------------------------------------------

  void Promise.all([rpc('snippet-get-status'), rpc('crawl-progress')]).then(([status, progress]) => {
    applyStatus(status);
    applyProgress(progress);
    if (progress.state === 'running') startPoll();
  });

  // ---------------------------------------------------------------------------
  // Event listeners
  // ---------------------------------------------------------------------------

  const ac = new AbortController();

  masterCb.addEventListener('change', async () => {
    const on = masterCb.checked;
    masterCb.disabled = true;
    hideError();

    if (on) {
      // permissions.request MUST be called synchronously inside a user-gesture handler.
      let granted = false;
      try {
        granted = await browser.permissions.request({ origins: ['<all_urls>'] });
      } catch { /* denied */ }
      if (!granted) {
        showError(PERMISSION_MSG);
        masterCb.checked = false;
        masterCb.disabled = false;
        return;
      }
    }

    try {
      await rpc('snippet-set-enabled', on);
      oppoCb.disabled = !on;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('permission-denied')) {
        showError(PERMISSION_MSG);
        masterCb.checked = !on;
      }
    } finally {
      masterCb.disabled = false;
    }
  }, { signal: ac.signal });

  oppoCb.addEventListener('change', async () => {
    const on = oppoCb.checked;
    oppoCb.disabled = true;

    if (on) {
      let granted = false;
      try {
        granted = await browser.permissions.request({ origins: ['<all_urls>'] });
      } catch { /* denied */ }
      if (!granted) {
        showError(PERMISSION_MSG);
        oppoCb.checked = false;
        oppoCb.disabled = !masterCb.checked;
        return;
      }
    }

    try {
      await rpc('snippet-set-opportunistic', on);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('permission-denied')) {
        showError(PERMISSION_MSG);
        oppoCb.checked = !on;
      }
    } finally {
      oppoCb.disabled = !masterCb.checked;
    }
  }, { signal: ac.signal });

  startBtn.addEventListener('click', async () => {
    hideError();
    try {
      // Ensure <all_urls> is granted synchronously in the click handler before RPC.
      const hasPermission = await browser.permissions.contains({ origins: ['<all_urls>'] });
      if (!hasPermission) {
        const granted = await browser.permissions.request({ origins: ['<all_urls>'] });
        if (!granted) {
          showError(PERMISSION_MSG);
          return;
        }
      }
      const res = await rpc('crawl-start');
      const p = await rpc('crawl-progress');
      applyProgress({ ...p, total: res.total });
      startPoll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('no-all-urls')) {
        showError(PERMISSION_MSG);
      }
    }
  }, { signal: ac.signal });

  pauseBtn.addEventListener('click', async () => {
    await rpc('crawl-pause');
    const p = await rpc('crawl-progress');
    applyProgress(p);
    stopPoll();
  }, { signal: ac.signal });

  cancelBtn.addEventListener('click', async () => {
    await rpc('crawl-cancel');
    const p = await rpc('crawl-progress');
    applyProgress(p);
    stopPoll();
  }, { signal: ac.signal });

  return {
    unmount() {
      ac.abort();
      stopPoll();
      container.remove();
    },
  };
}
