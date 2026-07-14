// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { mountRefinePill } from '../../../../src/ui/popup/refine-pill.js';

describe('mountRefinePill', () => {
  it('renders a button hidden by default', () => {
    const root = document.createElement('div');
    const handle = mountRefinePill(root, vi.fn());
    const btn = root.querySelector('button');
    expect(btn).not.toBeNull();
    expect(btn!.hidden).toBe(true);
    expect(handle.isVisible()).toBe(false);
  });

  it('show() reveals the pill; isVisible() returns true', () => {
    const root = document.createElement('div');
    const handle = mountRefinePill(root, vi.fn());
    handle.show();
    expect(handle.isVisible()).toBe(true);
    expect(root.querySelector('button')!.hidden).toBe(false);
  });

  it('click fires onApply and hides the pill', () => {
    const root = document.createElement('div');
    const onApply = vi.fn();
    const handle = mountRefinePill(root, onApply);
    handle.show();

    root.querySelector('button')!.click();

    expect(onApply).toHaveBeenCalledOnce();
    expect(handle.isVisible()).toBe(false);
  });

  it('hide() hides the pill', () => {
    const root = document.createElement('div');
    const handle = mountRefinePill(root, vi.fn());
    handle.show();
    handle.hide();
    expect(handle.isVisible()).toBe(false);
    expect(root.querySelector('button')!.hidden).toBe(true);
  });

  it('isVisible() reflects state transitions accurately', () => {
    const root = document.createElement('div');
    const handle = mountRefinePill(root, vi.fn());
    expect(handle.isVisible()).toBe(false);
    handle.show();
    expect(handle.isVisible()).toBe(true);
    handle.hide();
    expect(handle.isVisible()).toBe(false);
  });

  it('destroy() removes the button from the DOM', () => {
    const root = document.createElement('div');
    const handle = mountRefinePill(root, vi.fn());
    handle.destroy();
    expect(root.querySelector('button')).toBeNull();
  });
});
