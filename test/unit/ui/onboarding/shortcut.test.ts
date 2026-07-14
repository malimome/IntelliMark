// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { mountShortcut } from '../../../../src/ui/onboarding/steps/shortcut.js';
import type { StepDeps } from '../../../../src/ui/onboarding/steps/types.js';

const mockCommands = {
  getAll: vi.fn(async () => [{ name: '_execute_action', shortcut: '' }]),
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  update: vi.fn(async (_args: { name: string; shortcut: string }) => {}),
};

vi.mock('../../../../src/platform/index.js', () => ({
  browser: {
    commands: {
      getAll: () => mockCommands.getAll(),
      update: (args: unknown) => mockCommands.update(args as { name: string; shortcut: string }),
    },
  },
}));

function makeDeps(overrides: Partial<StepDeps> = {}): { deps: StepDeps; onFinish: ReturnType<typeof vi.fn> } {
  const onFinish = vi.fn();
  const deps: StepDeps = {
    rpc: vi.fn() as unknown as StepDeps['rpc'],
    onNext: vi.fn(),
    onFinish,
    ...overrides,
  };
  return { deps, onFinish };
}

describe('shortcut step', () => {
  it('renders 3 shortcut buttons plus None and Finish', () => {
    const root = document.createElement('div');
    const { deps } = makeDeps();
    mountShortcut(root, deps);

    const btns = Array.from(root.querySelectorAll<HTMLButtonElement>('.shortcut-btn')).map((b) => b.dataset['shortcut']);
    expect(btns).toContain('Alt+B');
    expect(btns).toContain('Alt+M');
    expect(btns).toContain('Ctrl+Shift+B');
    expect(btns).toContain('None');
    expect(root.querySelector('#shortcut-finish')).toBeTruthy();
  });

  it('clicking Alt+B calls browser.commands.update with the right args', async () => {
    mockCommands.update.mockClear();
    const root = document.createElement('div');
    const { deps } = makeDeps();
    mountShortcut(root, deps);

    const altB = root.querySelector<HTMLButtonElement>('[data-shortcut="Alt+B"]')!;
    altB.click();
    await Promise.resolve(); // flush microtasks

    expect(mockCommands.update).toHaveBeenCalledWith({ name: '_execute_action', shortcut: 'Alt+B' });
  });

  it('clicking Finish calls onFinish', () => {
    const root = document.createElement('div');
    const { deps, onFinish } = makeDeps();
    mountShortcut(root, deps);

    root.querySelector<HTMLButtonElement>('#shortcut-finish')!.click();
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it('selected button gets selected class after click', () => {
    const root = document.createElement('div');
    const { deps } = makeDeps();
    mountShortcut(root, deps);

    const altB = root.querySelector<HTMLButtonElement>('[data-shortcut="Alt+B"]')!;
    altB.click();
    expect(altB.classList.contains('selected')).toBe(true);
  });
});
