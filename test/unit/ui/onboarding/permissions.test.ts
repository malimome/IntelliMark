// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { mountPermissions } from '../../../../src/ui/onboarding/steps/permissions.js';
import type { StepDeps } from '../../../../src/ui/onboarding/steps/types.js';

vi.mock('../../../../src/shared/config.js', () => ({
  CONFIG: { MODEL_ID: 'test-model', BROWSER: 'chromium', BUILD_ID: 'test' },
}));

function makeDeps(overrides: Partial<StepDeps> = {}): { deps: StepDeps; onNext: ReturnType<typeof vi.fn> } {
  const onNext = vi.fn();
  const deps: StepDeps = { rpc: vi.fn() as unknown as StepDeps['rpc'], onNext, ...overrides };
  return { deps, onNext };
}

describe('permissions step', () => {
  it('renders permissions list including Bookmarks, Tabs, History', () => {
    const root = document.createElement('div');
    const { deps } = makeDeps();
    mountPermissions(root, deps);

    const items = Array.from(root.querySelectorAll('li')).map((li) => li.textContent);
    expect(items).toContain('Bookmarks');
    expect(items).toContain('Tabs');
    expect(items).toContain('History');
  });

  it('renders MODEL_ID from CONFIG', () => {
    const root = document.createElement('div');
    const { deps } = makeDeps();
    mountPermissions(root, deps);
    expect(root.textContent).toContain('test-model');
  });

  it('clicking Continue calls onNext', () => {
    const root = document.createElement('div');
    const { deps, onNext } = makeDeps();
    mountPermissions(root, deps);

    root.querySelector<HTMLButtonElement>('button')!.click();
    expect(onNext).toHaveBeenCalledTimes(1);
  });
});
