import type { RpcMethodMap } from '../../../shared/rpc-protocol.js';
import type { Source } from '../../../shared/item-types.js';

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

const SOURCE_LABELS: Record<Source, string> = {
  bookmark: 'Bookmarks',
  history: 'Browser history',
  tab: 'Open tabs',
};

const SOURCES: Source[] = ['bookmark', 'history', 'tab'];

export function mountSources(root: HTMLElement, rpc: RpcClient): { unmount: () => void } {
  const container = document.createElement('div');
  container.className = 'sources-container';

  const checkboxes = new Map<Source, HTMLInputElement>();
  const controllers: AbortController[] = [];

  // Render skeleton while loading
  for (const source of SOURCES) {
    const row = document.createElement('div');
    row.className = 'field';
    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = true;
    cb.disabled = true;
    cb.dataset.source = source;
    checkboxes.set(source, cb);
    label.appendChild(cb);
    label.appendChild(document.createTextNode(' ' + SOURCE_LABELS[source]));
    row.appendChild(label);
    container.appendChild(row);
  }
  root.appendChild(container);

  // Load initial state
  void rpc('sources-get').then((state) => {
    for (const source of SOURCES) {
      const cb = checkboxes.get(source)!;
      cb.checked = state[source];
      cb.disabled = false;
    }
  });

  // Attach change listeners
  const ac = new AbortController();
  controllers.push(ac);
  container.addEventListener('change', async (e) => {
    const target = e.target as HTMLInputElement;
    if (target.type !== 'checkbox') return;
    const source = target.dataset.source as Source | undefined;
    if (!source) return;
    target.disabled = true;
    try {
      await rpc('sources-toggle', source, target.checked);
    } finally {
      target.disabled = false;
    }
  }, { signal: ac.signal });

  return {
    unmount() {
      ac.abort();
      container.remove();
    },
  };
}
