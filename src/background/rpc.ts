import { browser } from '../platform/index.js';
import { isRpcRequest, type RpcResponse } from '../shared/rpc-protocol.js';

type Handler = (...args: unknown[]) => Promise<unknown>;
const handlers = new Map<string, Handler>();

export function registerHandler(method: string, handler: Handler): void {
  handlers.set(method, handler);
}

// Gate all dispatches on this promise so RPCs arriving during cold-boot
// don't fail with "unknown method" before handlers are registered.
// Defaults to an already-resolved promise (no gate). Call setReadyBarrier()
// before startRpcServer() to install the bootstrap barrier.
let readyBarrier: Promise<unknown> = Promise.resolve();

export function setReadyBarrier(p: Promise<unknown>): void {
  readyBarrier = p;
}

let started = false;
export function startRpcServer(): void {
  if (started) return;
  started = true;
  browser.runtime.onMessage.addListener(((msg: unknown, _sender: unknown, sendResponse: (r: unknown) => void) => {
    if (!isRpcRequest(msg)) return false;
    readyBarrier.then(() => {
      const handler = handlers.get(msg.method);
      if (!handler) {
        sendResponse({ ok: false, error: `unknown method: ${msg.method}` } satisfies RpcResponse);
        return;
      }
      try {
        Promise.resolve(handler(...msg.args))
          .then((value) => { sendResponse({ ok: true, value } satisfies RpcResponse); })
          .catch((err) => {
            const message = err instanceof Error ? err.message : String(err);
            sendResponse({ ok: false, error: message } satisfies RpcResponse);
          });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        sendResponse({ ok: false, error: `handler-threw: ${message}` } satisfies RpcResponse);
      }
    }).catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      sendResponse({ ok: false, error: `bootstrap-failed: ${message}` } satisfies RpcResponse);
    });
    return true; // always async (barrier may delay dispatch)
  }) as Parameters<typeof browser.runtime.onMessage.addListener>[0]);
}
