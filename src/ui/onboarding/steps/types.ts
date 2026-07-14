import type { RpcMethodMap } from '../../../shared/rpc-protocol.js';

export type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

export type StepDeps = {
  rpc: RpcClient;
  onNext: () => void;
  onSkip?: () => void;
  onFinish?: () => void;
};

export type StepMounted = { unmount: () => void };
