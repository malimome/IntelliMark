import type { RpcMethodMap } from '../../../shared/rpc-protocol.js';

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

type DetailedUsage = RpcMethodMap['storage-usage-detailed']['result'];

function fmtMB(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

const BUDGET_MIN_MB = 10;
const BUDGET_MAX_MB = 500;
const BUDGET_STEP_MB = 5;
const DEBOUNCE_MS = 400;

const STORE_DEFS: { key: keyof Omit<DetailedUsage, 'totalBytes' | 'budgetBytes'>; label: string; hasCount: boolean }[] = [
  { key: 'items', label: 'Items', hasCount: true },
  { key: 'vectors', label: 'Vectors', hasCount: true },
  { key: 'snippets', label: 'Snippets', hasCount: true },
  { key: 'lex', label: 'Lex index', hasCount: false },
  { key: 'meta', label: 'Meta', hasCount: false },
  { key: 'jobs', label: 'Jobs', hasCount: true },
];

export function mountStorage(root: HTMLElement, rpc: RpcClient): { unmount: () => void } {
  const container = document.createElement('div');
  container.className = 'storage-container';

  // Segmented bar
  const barEl = document.createElement('div');
  barEl.className = 'usage-bar';
  STORE_DEFS.forEach(({ key }) => {
    const seg = document.createElement('div');
    seg.className = `bar-seg bar-seg--${key}`;
    seg.dataset['store'] = key;
    barEl.appendChild(seg);
  });
  container.appendChild(barEl);

  // Legend rows
  const legendEl = document.createElement('div');
  legendEl.className = 'store-legend';
  container.appendChild(legendEl);

  // Total bytes line
  const totalEl = document.createElement('div');
  totalEl.className = 'total-bytes';
  container.appendChild(totalEl);

  // Budget slider row
  const budgetRow = document.createElement('div');
  budgetRow.className = 'budget-row';
  const budgetLabel = document.createElement('label');
  budgetLabel.textContent = 'Storage budget: ';
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = String(BUDGET_MIN_MB);
  slider.max = String(BUDGET_MAX_MB);
  slider.step = String(BUDGET_STEP_MB);
  slider.value = '50';
  const sliderValEl = document.createElement('span');
  sliderValEl.className = 'value-label';
  budgetLabel.appendChild(slider);
  budgetRow.appendChild(budgetLabel);
  budgetRow.appendChild(sliderValEl);
  container.appendChild(budgetRow);

  // Rebuild controls
  const rebuildControls = document.createElement('div');
  rebuildControls.className = 'rebuild-controls';

  const rebuildLexBtn = makeRebuildBtn('Rebuild lex index', 'btn-rebuild-lex');
  const rebuildVecsBtn = makeRebuildBtn('Rebuild vectors', 'btn-rebuild-vectors');
  const clearHistBtn = makeRebuildBtn('Clear history index', 'btn-clear-history');
  rebuildControls.appendChild(rebuildLexBtn);
  rebuildControls.appendChild(rebuildVecsBtn);
  rebuildControls.appendChild(clearHistBtn);
  container.appendChild(rebuildControls);

  // Clear button
  const clearBtn = document.createElement('button');
  clearBtn.className = 'btn-danger';
  clearBtn.textContent = 'Clear everything';
  container.appendChild(clearBtn);

  // Backup & restore section
  const backupSection = document.createElement('div');
  backupSection.className = 'backup-section';

  const backupHeading = document.createElement('h3');
  backupHeading.textContent = 'Backup & restore';
  backupSection.appendChild(backupHeading);

  const exportBtn = document.createElement('button');
  exportBtn.className = 'btn-export';
  exportBtn.textContent = 'Export profile';
  backupSection.appendChild(exportBtn);

  const importBtn = document.createElement('button');
  importBtn.className = 'btn-import';
  importBtn.textContent = 'Import profile';
  backupSection.appendChild(importBtn);

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.json';
  fileInput.style.display = 'none';
  backupSection.appendChild(fileInput);

  const backupStatus = document.createElement('div');
  backupStatus.className = 'backup-status';
  backupSection.appendChild(backupStatus);

  container.appendChild(backupSection);

  root.appendChild(container);

  let clearTimer: ReturnType<typeof setTimeout> | undefined;
  let confirming = false;

  function renderUsage(data: DetailedUsage): void {
    const totalStoreBytes = STORE_DEFS.reduce((s, { key }) => s + (data[key] as { bytes: number }).bytes, 0) || 1;

    // Update bar segments
    for (const { key } of STORE_DEFS) {
      const bytes = (data[key] as { bytes: number }).bytes;
      const seg = barEl.querySelector<HTMLElement>(`.bar-seg--${key}`)!;
      seg.style.flex = String(bytes || 0.001); // minimum flex so zero stores still show
    }

    // Rebuild legend
    legendEl.innerHTML = '';
    for (const { key, label, hasCount } of STORE_DEFS) {
      const storeData = data[key] as { bytes: number; count?: number };
      const pct = ((storeData.bytes / totalStoreBytes) * 100).toFixed(1);
      const row = document.createElement('div');
      row.className = `store-row store-row--${key}`;
      const countStr = hasCount && (storeData as { count: number }).count !== undefined
        ? ` · ${(storeData as { count: number }).count} rows`
        : '';
      row.innerHTML = `
        <span class="store-label store-label--${key}">${label}</span>
        <span class="store-bytes">${fmtMB(storeData.bytes)} (${pct}%)${countStr}</span>
      `;
      legendEl.appendChild(row);
    }

    totalEl.textContent = `Used: ${fmtMB(data.totalBytes)} · Budget: ${fmtMB(data.budgetBytes)}`;
    const budgetMB = Math.round(data.budgetBytes / (1024 * 1024));
    slider.value = String(Math.min(BUDGET_MAX_MB, Math.max(BUDGET_MIN_MB, budgetMB)));
    sliderValEl.textContent = slider.value + ' MB';
  }

  async function loadUsage(): Promise<void> {
    const data = await rpc('storage-usage-detailed');
    renderUsage(data);
  }

  void loadUsage();

  // Slider debounce
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  const ac = new AbortController();

  slider.addEventListener('input', () => {
    sliderValEl.textContent = slider.value + ' MB';
    clearTimeout_(debounceTimer);
    debounceTimer = setTimeout(() => {
      void rpc('storage-set-budget', Number(slider.value) * 1024 * 1024);
    }, DEBOUNCE_MS);
  }, { signal: ac.signal });

  // Rebuild buttons
  rebuildLexBtn.addEventListener('click', async () => {
    if (!confirm('Rebuild lexical index? This re-indexes all items.')) return;
    await runRebuild(rebuildLexBtn, 'rebuild-lex');
  }, { signal: ac.signal });

  rebuildVecsBtn.addEventListener('click', async () => {
    if (!confirm('Rebuild all vector embeddings? This enqueues re-embed jobs for every item.')) return;
    await runRebuild(rebuildVecsBtn, 'rebuild-vectors');
  }, { signal: ac.signal });

  clearHistBtn.addEventListener('click', async () => {
    if (!confirm('Delete all history items and their vectors/snippets? This cannot be undone.')) return;
    await runRebuild(clearHistBtn, 'clear-history-index');
    void loadUsage();
  }, { signal: ac.signal });

  async function runRebuild(
    btn: HTMLButtonElement,
    method: 'rebuild-lex' | 'rebuild-vectors' | 'clear-history-index',
  ): Promise<void> {
    const label = btn.textContent ?? '';
    btn.disabled = true;
    btn.textContent = '…';
    try {
      await rpc(method);
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  // Clear everything (double-click pattern)
  clearBtn.addEventListener('click', async () => {
    if (!confirming) {
      confirming = true;
      clearBtn.textContent = 'Confirm clear?';
      clearBtn.classList.add('confirming');
      clearTimer = setTimeout(() => {
        confirming = false;
        clearBtn.textContent = 'Clear everything';
        clearBtn.classList.remove('confirming');
      }, 4000);
    } else {
      clearTimeout_(clearTimer);
      confirming = false;
      clearBtn.textContent = 'Clear everything';
      clearBtn.classList.remove('confirming');
      clearBtn.disabled = true;
      try {
        await rpc('clear-all');
        await loadUsage();
      } finally {
        clearBtn.disabled = false;
      }
    }
  }, { signal: ac.signal });

  // Export profile
  exportBtn.addEventListener('click', async () => {
    const label = exportBtn.textContent ?? '';
    exportBtn.disabled = true;
    exportBtn.textContent = '…';
    backupStatus.textContent = '';
    try {
      const { json } = await rpc('export-profile');
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      a.download = `intellimark-profile-${date}.json`;
      a.href = url;
      a.click();
      URL.revokeObjectURL(url);
      backupStatus.textContent = 'Export complete.';
    } catch (err) {
      backupStatus.textContent = `Export failed: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      exportBtn.disabled = false;
      exportBtn.textContent = label;
    }
  }, { signal: ac.signal });

  // Import profile — file picker delegates to hidden input
  importBtn.addEventListener('click', () => { fileInput.click(); }, { signal: ac.signal });

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const json = reader.result as string;
      fileInput.value = '';
      if (!confirm('Replace all local data with imported profile? This cannot be undone.')) return;
      const label = importBtn.textContent ?? '';
      importBtn.disabled = true;
      importBtn.textContent = '…';
      backupStatus.textContent = '';
      try {
        const result = await rpc('import-profile', json, false);
        backupStatus.textContent =
          `Imported: ${result.items} items, ${result.vectors} vectors, ${result.snippets} snippets` +
          (result.skipped > 0 ? ` (${result.skipped} skipped)` : '') +
          (result.reembedEnqueued > 0 ? ` — ${result.reembedEnqueued} re-embed jobs queued` : '');
        void loadUsage();
      } catch (err) {
        backupStatus.textContent = `Import failed: ${err instanceof Error ? err.message : String(err)}`;
      } finally {
        importBtn.disabled = false;
        importBtn.textContent = label;
      }
    };
    reader.readAsText(file);
  }, { signal: ac.signal });

  return {
    unmount() {
      ac.abort();
      clearTimeout_(debounceTimer);
      clearTimeout_(clearTimer);
      container.remove();
    },
  };
}

function makeRebuildBtn(label: string, className: string): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.className = `btn-rebuild ${className}`;
  btn.textContent = label;
  return btn;
}

function clearTimeout_(id: ReturnType<typeof setTimeout> | undefined): void {
  if (id !== undefined) clearTimeout(id);
}
