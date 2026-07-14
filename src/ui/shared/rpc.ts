import { browser } from '../../platform/index.js';
import type { RpcRequest, RpcResponse } from '../../shared/rpc-protocol.js';

export async function rpc<T = unknown>(method: string, ...args: unknown[]): Promise<T> {
  const req: RpcRequest = { method, args };
  const resp = (await browser.runtime.sendMessage(req)) as RpcResponse<T> | undefined;
  if (!resp) throw new Error(`no rpc response for ${method}`);
  if (!resp.ok) throw new Error(resp.error);
  return resp.value;
}
