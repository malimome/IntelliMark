import { CONFIG } from '../../../shared/config.js';
import type { RpcMethodMap } from '../../../shared/rpc-protocol.js';

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function mountModel(root: HTMLElement, _rpc: RpcClient): { unmount: () => void } {
  const el = document.createElement('div');
  el.className = 'model-info';
  el.innerHTML = `
    <span class="badge">Local</span>
    <span>Model: <strong>${CONFIG.MODEL_ID}</strong></span>
    <span>Runs on your device.</span>
  `;
  root.appendChild(el);
  return {
    unmount() {
      el.remove();
    },
  };
}
