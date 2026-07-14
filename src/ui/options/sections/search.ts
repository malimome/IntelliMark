import type { RpcMethodMap } from '../../../shared/rpc-protocol.js';

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

type SearchSettings = { scoreFloor: number; halflifeDays: number; historyInZeroState: boolean };

const DEBOUNCE_MS = 300;

export function mountSearch(root: HTMLElement, rpc: RpcClient): { unmount: () => void } {
  const container = document.createElement('div');
  container.className = 'search-container';

  // Score floor slider
  const floorRow = document.createElement('div');
  floorRow.className = 'field';
  const floorLabel = document.createElement('label');
  floorLabel.textContent = 'Score floor: ';
  const floorSlider = document.createElement('input');
  floorSlider.type = 'range';
  floorSlider.min = '0';
  floorSlider.max = '1';
  floorSlider.step = '0.05';
  floorSlider.value = '0.25';
  const floorVal = document.createElement('span');
  floorVal.className = 'value-label';
  floorVal.textContent = '0.25';
  floorLabel.appendChild(floorSlider);
  floorRow.appendChild(floorLabel);
  floorRow.appendChild(floorVal);
  container.appendChild(floorRow);

  // Halflife slider
  const halflifeRow = document.createElement('div');
  halflifeRow.className = 'field';
  const halflifeLabel = document.createElement('label');
  halflifeLabel.textContent = 'Recency half-life (days): ';
  const halflifeSlider = document.createElement('input');
  halflifeSlider.type = 'range';
  halflifeSlider.min = '1';
  halflifeSlider.max = '365';
  halflifeSlider.step = '1';
  halflifeSlider.value = '30';
  const halflifeVal = document.createElement('span');
  halflifeVal.className = 'value-label';
  halflifeVal.textContent = '30';
  halflifeLabel.appendChild(halflifeSlider);
  halflifeRow.appendChild(halflifeLabel);
  halflifeRow.appendChild(halflifeVal);
  container.appendChild(halflifeRow);

  // History-in-zero-state checkbox
  const histRow = document.createElement('div');
  histRow.className = 'field';
  const histLabel = document.createElement('label');
  const histCb = document.createElement('input');
  histCb.type = 'checkbox';
  histLabel.appendChild(histCb);
  histLabel.appendChild(document.createTextNode(' Show history in zero state'));
  histRow.appendChild(histLabel);
  container.appendChild(histRow);

  root.appendChild(container);

  function applySettings(s: SearchSettings): void {
    floorSlider.value = String(s.scoreFloor);
    floorVal.textContent = s.scoreFloor.toFixed(2);
    halflifeSlider.value = String(s.halflifeDays);
    halflifeVal.textContent = String(s.halflifeDays);
    histCb.checked = s.historyInZeroState;
  }

  void rpc('search-settings-get').then(applySettings);

  const ac = new AbortController();
  let floorTimer: ReturnType<typeof setTimeout> | undefined;
  let halflifeTimer: ReturnType<typeof setTimeout> | undefined;

  floorSlider.addEventListener('input', () => {
    floorVal.textContent = Number(floorSlider.value).toFixed(2);
    if (floorTimer !== undefined) clearTimeout(floorTimer);
    floorTimer = setTimeout(() => {
      void rpc('search-settings-set', { scoreFloor: Number(floorSlider.value) });
    }, DEBOUNCE_MS);
  }, { signal: ac.signal });

  halflifeSlider.addEventListener('input', () => {
    halflifeVal.textContent = halflifeSlider.value;
    if (halflifeTimer !== undefined) clearTimeout(halflifeTimer);
    halflifeTimer = setTimeout(() => {
      void rpc('search-settings-set', { halflifeDays: Number(halflifeSlider.value) });
    }, DEBOUNCE_MS);
  }, { signal: ac.signal });

  histCb.addEventListener('change', () => {
    void rpc('search-settings-set', { historyInZeroState: histCb.checked });
  }, { signal: ac.signal });

  return {
    unmount() {
      ac.abort();
      if (floorTimer !== undefined) clearTimeout(floorTimer);
      if (halflifeTimer !== undefined) clearTimeout(halflifeTimer);
      container.remove();
    },
  };
}
