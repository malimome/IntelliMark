import { describe, it, expect, vi, afterEach } from 'vitest';

// Build fake browser.runtime for both sides.
type Listener = (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => boolean | void | Promise<void>;

function makeFakeBrowser() {
  const listeners: Listener[] = [];
  return {
    runtime: {
      onMessage: { addListener: (l: Listener) => { listeners.push(l); } },
      sendMessage: async (msg: unknown) => {
        for (const l of listeners) {
          let response: unknown;
          const r = l(msg, {}, (v) => { response = v; });
          if (r === true) {
            // async — wait one tick for handler to call sendResponse
            await new Promise(res => setTimeout(res, 0));
            await new Promise(res => setTimeout(res, 0));
          }
          if (response !== undefined) return response;
        }
        return undefined;
      }
    }
  };
}

// Import lazily so we can inject the fake.
const fake = makeFakeBrowser();
vi.mock('../../../src/platform/index.js', () => ({ browser: fake }));

const { registerHandler, startRpcServer, setReadyBarrier } = await import('../../../src/background/rpc.js');
const { rpc } = await import('../../../src/ui/shared/rpc.js');

describe('rpc round-trip', () => {
  it('returns the handler value', async () => {
    registerHandler('ping', async () => 'pong');
    startRpcServer();
    await expect(rpc<string>('ping')).resolves.toBe('pong');
  });

  it('surfaces handler errors', async () => {
    registerHandler('boom', async () => { throw new Error('kaboom'); });
    startRpcServer();
    await expect(rpc<void>('boom')).rejects.toThrow('kaboom');
  });

  it('rejects with unknown method for unregistered handlers', async () => {
    startRpcServer();
    await expect(rpc<void>('does-not-exist')).rejects.toThrow('unknown method');
  });
});

describe('rpc ready barrier', () => {
  afterEach(() => {
    // Reset to a resolved barrier so state doesn't leak into other tests.
    setReadyBarrier(Promise.resolve());
  });

  it('dispatches are deferred until the barrier resolves', async () => {
    let dispatched = false;
    let resolveBarrier!: () => void;
    const barrier = new Promise<void>(res => { resolveBarrier = res; });

    setReadyBarrier(barrier);
    registerHandler('barrier-method', async () => { dispatched = true; return 'ok'; });

    const rpcPromise = rpc<string>('barrier-method');

    // Synchronous check: handler must not run while barrier is still pending.
    expect(dispatched).toBe(false);

    // Unblock the barrier; dispatch becomes a microtask and runs before any
    // setTimeout macrotask, so the fake sendMessage captures the response.
    resolveBarrier();

    const result = await rpcPromise;

    expect(dispatched).toBe(true);
    expect(result).toBe('ok');
  });
});
