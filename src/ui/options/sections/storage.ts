import type { RpcMethodMap } from '../../../shared/rpc-protocol.js';

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

type UsageData = {
  items: number;
  vectors: number;
  snippets: number;
  totalBytes: number;
  budgetBytes: number;
};

function fmtMB(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

const BUDGET_MIN_MB = 10;
const BUDGET_MAX_MB = 500;
const BUDGET_STEP_MB = 5;
const DEBOUNCE_MS = 400;

export function mountStorage(root: HTMLElement, rpc: RpcClient): { unmount: () => void } {
  const container = document.createElement('div');
  container.className = 'storage-container';

  // Usage bars
  const barsEl = document.createElement('div');
  barsEl.className = 'usage-bars';
  container.appendChild(barsEl);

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

  // Clear button
  const clearBtn = document.createElement('button');
  clearBtn.className = 'btn-danger';
  clearBtn.textContent = 'Clear everything';
  container.appendChild(clearBtn);

  root.appendChild(container);

  let clearTimer: ReturnType<typeof setTimeout> | undefined;
  let confirming = false;

  function renderUsage(data: UsageData): void {
    const total = data.items + data.vectors + data.snippets || 1;
    const rows: { key: string; label: string; count: number }[] = [
      { key: 'items', label: 'Items', count: data.items },
      { key: 'vectors', label: 'Vectors', count: data.vectors },
      { key: 'snippets', label: 'Snippets', count: data.snippets },
    ];
    barsEl.innerHTML = '';
    for (const row of rows) {
      const pct = Math.min(100, (row.count / total) * 100);
      const rowEl = document.createElement('div');
      rowEl.className = `usage-bar-row ${row.key}`;
      rowEl.innerHTML = `
        <span class="bar-label">${row.label}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        <span class="bar-count">${row.count}</span>
      `;
      barsEl.appendChild(rowEl);
    }
    totalEl.textContent = `Used: ${fmtMB(data.totalBytes)} · Budget: ${fmtMB(data.budgetBytes)}`;
    const budgetMB = Math.round(data.budgetBytes / (1024 * 1024));
    slider.value = String(Math.min(BUDGET_MAX_MB, Math.max(BUDGET_MIN_MB, budgetMB)));
    sliderValEl.textContent = slider.value + ' MB';
  }

  async function loadUsage(): Promise<void> {
    const data = await rpc('storage-usage');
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

  return {
    unmount() {
      ac.abort();
      clearTimeout_(debounceTimer);
      clearTimeout_(clearTimer);
      container.remove();
    },
  };
}

function clearTimeout_(id: ReturnType<typeof setTimeout> | undefined): void {
  if (id !== undefined) clearTimeout(id);
}
