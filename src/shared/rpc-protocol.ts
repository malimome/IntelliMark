import type { RpcRequest, RpcResponse } from './types.js';
export type { RpcRequest, RpcResponse };

export function isRpcRequest(x: unknown): x is RpcRequest {
  return typeof x === 'object' && x !== null
    && typeof (x as RpcRequest).method === 'string'
    && Array.isArray((x as RpcRequest).args);
}
