import { describe, it, expect, vi, afterEach } from 'vitest';

// Build a minimal fake browser for dispatcher-level tests.
type Listener = (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => boolean | void;

function makeFakeBrowser() {
  const listeners: Listener[] = [];
  return {
    runtime: {
      onMessage: { addListener: (l: Listener) => { listeners.push(l); } },
      /** Simulate a round-trip; waits two microtask + macrotask ticks for async responses. */
      sendMessage: async (msg: unknown): Promise<unknown> => {
        for (const l of listeners) {
          let response: unknown;
          const r = l(msg, {}, (v) => { response = v; });
          if (r === true) {
            await new Promise(res => setTimeout(res, 0));
            await new Promise(res => setTimeout(res, 0));
          }
          if (response !== undefined) return response;
        }
        return undefined;
      },
    },
  };
}

const fake = makeFakeBrowser();
vi.mock('../../../src/platform/index.js', () => ({ browser: fake }));

const { registerHandler, startRpcServer, setReadyBarrier } =
  await import('../../../src/background/rpc.js');
const { rpc } = await import('../../../src/ui/shared/rpc.js');

startRpcServer();

afterEach(() => {
  // Always reset to a resolved barrier so state does not leak.
  setReadyBarrier(Promise.resolve());
});

describe('rpc dispatcher — bootstrap failure', () => {
  it('bootstrap rejection → caller receives {ok:false, error:/bootstrap-failed/}', async () => {
    setReadyBarrier(Promise.reject(new Error('init-went-wrong')));
    await expect(rpc<void>('ping')).rejects.toThrow(/bootstrap-failed/);
  });
});

describe('rpc dispatcher — synchronous handler throw', () => {
  it('sync throw → caller receives {ok:false, error:/handler-threw/}', async () => {
    registerHandler('sync-throw', () => { throw new Error('sync-bomb'); });
    await expect(rpc<void>('sync-throw')).rejects.toThrow(/handler-threw/);
  });
});

describe('rpc dispatcher — rejected handler promise', () => {
  it('rejected promise → caller receives {ok:false, error:<message>}', async () => {
    registerHandler('async-reject', async () => { throw new Error('async-bomb'); });
    await expect(rpc<void>('async-reject')).rejects.toThrow('async-bomb');
  });
});

describe('rpc dispatcher — happy path', () => {
  it('resolved promise → caller receives the value', async () => {
    registerHandler('echo', async (x) => x);
    await expect(rpc<string>('echo', 'hello')).resolves.toBe('hello');
  });

  it('unknown method → {ok:false, error:/unknown method/}', async () => {
    await expect(rpc<void>('no-such-method-d1')).rejects.toThrow(/unknown method/);
  });
});
