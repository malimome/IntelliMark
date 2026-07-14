import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../src/platform/index.js', () => ({
  browser: {
    runtime: {
      onStartup: { addListener: vi.fn() },
    },
  },
}));

vi.mock('../../../src/models/router.js', () => ({
  embedQuery: vi.fn(),
  embedIndex: vi.fn(),
}));

import { browser } from '../../../src/platform/index.js';
import { embedQuery } from '../../../src/models/router.js';
import { installStartupWarm } from '../../../src/background/warm.js';

describe('installStartupWarm', () => {
  beforeEach(() => {
    vi.mocked(browser.runtime.onStartup!.addListener).mockClear();
    vi.mocked(embedQuery).mockReset();
  });

  it('registers a listener on runtime.onStartup', () => {
    installStartupWarm();
    expect(browser.runtime.onStartup!.addListener).toHaveBeenCalledTimes(1);
  });

  it('calls embedQuery("warm") when the startup event fires', async () => {
    vi.mocked(embedQuery).mockResolvedValue(new Float32Array(4));
    installStartupWarm();
    // Retrieve the registered listener and simulate the event.
    const listener = vi.mocked(browser.runtime.onStartup!.addListener).mock.calls[0][0] as () => void;
    listener();
    await vi.waitFor(() => expect(vi.mocked(embedQuery)).toHaveBeenCalledTimes(1));
    expect(vi.mocked(embedQuery)).toHaveBeenCalledWith('warm');
  });

  it('swallows embedQuery errors without crashing', async () => {
    vi.mocked(embedQuery).mockRejectedValue(new Error('model load failed'));
    installStartupWarm();
    const listener = vi.mocked(browser.runtime.onStartup!.addListener).mock.calls[0][0] as () => void;
    listener();
    await new Promise((r) => setTimeout(r, 10));
    // No unhandled rejection — test passes if we reach here.
  });
});
