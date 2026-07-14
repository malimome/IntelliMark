// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { mountModel } from '../../../../src/ui/options/sections/model.js';
import type { RpcMethodMap } from '../../../../src/shared/rpc-protocol.js';

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

const noop = (() => Promise.resolve()) as unknown as RpcClient;

describe('model section', () => {
  it('renders "Local" badge', () => {
    const root = document.createElement('div');
    mountModel(root, noop);
    expect(root.textContent).toMatch(/Local/);
  });

  it('renders MODEL_ID (unset in test env)', () => {
    const root = document.createElement('div');
    mountModel(root, noop);
    // At test time MODEL_ID falls back to "unset"
    expect(root.textContent).toMatch(/unset/);
  });

  it('renders "Runs on your device" text', () => {
    const root = document.createElement('div');
    mountModel(root, noop);
    expect(root.textContent).toMatch(/Runs on your device/);
  });

  it('unmount removes element', () => {
    const root = document.createElement('div');
    const { unmount } = mountModel(root, noop);
    expect(root.children.length).toBe(1);
    unmount();
    expect(root.children.length).toBe(0);
  });
});
