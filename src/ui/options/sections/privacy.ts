import type { RpcMethodMap } from '../../../shared/rpc-protocol.js';

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function mountPrivacy(root: HTMLElement, _rpc: RpcClient): { unmount: () => void } {
  const container = document.createElement('div');
  container.className = 'privacy-text';
  container.innerHTML = `
    <p>Everything stays on your device. IntelliMark never sends your data to external servers.</p>
    <p>No sign-in is required. No analytics, telemetry, or usage reporting of any kind.</p>
    <p>Vectors and text are indexed locally using an on-device model that runs entirely in the browser.</p>
    <p>You can clear all stored data at any time from the Storage section above.</p>
    <p>The extension requests only the permissions it needs: bookmarks, history, tabs, and local storage.</p>
  `;
  root.appendChild(container);
  return {
    unmount() {
      container.remove();
    },
  };
}
