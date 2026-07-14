import type { RpcMethodMap } from '../../../shared/rpc-protocol.js';

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

export function mountExperimental(root: HTMLElement, rpc: RpcClient): { unmount: () => void } {
  const container = document.createElement('div');
  container.className = 'experimental-container';

  // -- Sidebar toggle
  const row = document.createElement('div');
  row.className = 'field';
  const label = document.createElement('label');
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.disabled = true;
  cb.dataset.role = 'sidebar-enabled';
  label.appendChild(cb);
  label.appendChild(document.createTextNode(' Enable side panel (experimental)'));
  row.appendChild(label);

  const note = document.createElement('p');
  note.className = 'experimental-note';
  note.textContent =
    'Opens IntelliMark in the browser side panel and shows similar pages after you dwell on a page for 5 seconds.';
  row.appendChild(note);

  container.appendChild(row);
  root.appendChild(container);

  // ---------------------------------------------------------------------------
  // Initial load
  // ---------------------------------------------------------------------------

  void rpc('sidebar-get-enabled').then((enabled) => {
    cb.checked = enabled;
    cb.disabled = false;
  });

  // ---------------------------------------------------------------------------
  // Event listeners
  // ---------------------------------------------------------------------------

  const ac = new AbortController();

  cb.addEventListener(
    'change',
    async () => {
      const on = cb.checked;
      cb.disabled = true;
      try {
        await rpc('sidebar-set-enabled', on);
      } catch {
        cb.checked = !on;
      } finally {
        cb.disabled = false;
      }
    },
    { signal: ac.signal },
  );

  return {
    unmount() {
      ac.abort();
      container.remove();
    },
  };
}
