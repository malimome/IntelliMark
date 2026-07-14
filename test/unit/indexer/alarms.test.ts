import { describe, it, expect, vi, beforeEach } from 'vitest';
import { installAlarms, LRU_SWEEP_ALARM, _resetAlarmsForTests } from '../../../src/indexer/alarms.js';
import { jobs } from '../../../src/storage/jobs.js';

vi.mock('../../../src/platform/index.js', () => ({ browser: {} }));

function fakeBrowser() {
  const listeners: Array<(a: { name: string }) => void> = [];
  return {
    _fire: (name: string) => listeners.forEach((f) => f({ name })),
    alarms: {
      create: vi.fn(),
      get: vi.fn(async () => undefined),
      onAlarm: { addListener: (f: (a: { name: string }) => void) => listeners.push(f) },
    },
  };
}

beforeEach(() => {
  _resetAlarmsForTests();
});

describe('alarms', () => {
  it('creates lru-sweep alarm exactly once', async () => {
    const b = fakeBrowser();
    await installAlarms(b as unknown as Parameters<typeof installAlarms>[0]);
    await installAlarms(b as unknown as Parameters<typeof installAlarms>[0]);
    expect(b.alarms.create).toHaveBeenCalledTimes(1);
    expect(b.alarms.create).toHaveBeenCalledWith(LRU_SWEEP_ALARM, { periodInMinutes: 24 * 60 });
  });

  it('enqueues lru-sweep job on alarm', async () => {
    const b = fakeBrowser();
    await installAlarms(b as unknown as Parameters<typeof installAlarms>[0]);
    b._fire(LRU_SWEEP_ALARM);
    await new Promise((r) => queueMicrotask(() => r(undefined)));
    const pending = await jobs.pending();
    expect(pending[0].type).toBe('lru-sweep');
  });
});
