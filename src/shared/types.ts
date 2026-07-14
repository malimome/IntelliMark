export type BrowserId = 'chromium' | 'firefox';

export type RpcRequest = { method: string; args: unknown[] };
export type RpcResponse<T = unknown> =
  | { ok: true; value: T }
  | { ok: false; error: string };
