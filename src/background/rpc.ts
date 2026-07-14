import { browser } from '../platform/index.js';
import { isRpcRequest, type RpcResponse } from '../shared/rpc-protocol.js';

type Handler = (...args: unknown[]) => Promise<unknown>;
const handlers = new Map<string, Handler>();

export function registerHandler(method: string, handler: Handler): void {
  handlers.set(method, handler);
}

let started = false;
export function startRpcServer(): void {
  if (started) return;
  started = true;
  browser.runtime.onMessage.addListener(((msg: unknown, _sender: unknown, sendResponse: (r: unknown) => void) => {
    if (isRpcRequest(msg)) {
      const handler = handlers.get(msg.method);
      if (!handler) {
        const resp: RpcResponse = { ok: false, error: `unknown method: ${msg.method}` };
        sendResponse(resp);
      } else {
        handler(...msg.args)
          .then((value) => { sendResponse({ ok: true, value } satisfies RpcResponse); })
          .catch((err) => {
            const message = err instanceof Error ? err.message : String(err);
            sendResponse({ ok: false, error: message } satisfies RpcResponse);
          });
      }
    }
    return true; // keep channel open for async sendResponse
  }) as Parameters<typeof browser.runtime.onMessage.addListener>[0]);
}
