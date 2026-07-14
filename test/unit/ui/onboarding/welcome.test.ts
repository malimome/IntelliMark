// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { mountWelcome } from '../../../../src/ui/onboarding/steps/welcome.js';
import type { StepDeps } from '../../../../src/ui/onboarding/steps/types.js';

function makeDeps(overrides: Partial<StepDeps> = {}): { deps: StepDeps; onNext: ReturnType<typeof vi.fn> } {
  const onNext = vi.fn();
  const deps: StepDeps = { rpc: vi.fn() as unknown as StepDeps['rpc'], onNext, ...overrides };
  return { deps, onNext };
}

describe('welcome step', () => {
  it('renders paragraph and Continue button', () => {
    const root = document.createElement('div');
    const { deps } = makeDeps();
    mountWelcome(root, deps);

    expect(root.querySelector('p')?.textContent).toMatch(/IntelliMark/);
    expect(root.querySelector('button')?.textContent?.trim()).toBe('Continue');
  });

  it('clicking Continue calls onNext once', () => {
    const root = document.createElement('div');
    const { deps, onNext } = makeDeps();
    mountWelcome(root, deps);

    root.querySelector<HTMLButtonElement>('button')!.click();
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('unmount removes click listener so onNext is not called after unmount', () => {
    const root = document.createElement('div');
    const { deps, onNext } = makeDeps();
    const { unmount } = mountWelcome(root, deps);

    unmount();
    root.querySelector<HTMLButtonElement>('button')!.click();
    expect(onNext).not.toHaveBeenCalled();
  });
});
