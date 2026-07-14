import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../src/platform/index.js', () => ({ browser: {} }));

import { installHistoryListeners, _resetHistoryProducerForTests } from '../../../src/indexer/producers/history.js';
import { items } from '../../../src/storage/items.js';
import { jobs } from '../../../src/storage/jobs.js';

type AlarmListener = (alarm: { name: string }) => void;

function fakeBrowser() {
  const visited: Array<(item: { url: string; title: string }) => Promise<void> | void> = [];
  const alarmListeners: AlarmListener[] = [];
  const sessionStore: Record<string, unknown> = {};

  return {
    _fireVisit: async (item: { url: string; title: string }) => {
      await Promise.all(visited.map((f) => f(item)));
    },
    _fireAlarm: async (name: string) => {
      await Promise.all(alarmListeners.map((f) => f({ name })));
    },
    _sessionStore: sessionStore,
    history: {
      onVisited: { addListener: (f: (i: { url: string; title: string }) => void) => visited.push(f) },
    },
    alarms: {
      create: vi.fn(),
      onAlarm: { addListener: (f: AlarmListener) => alarmListeners.push(f) },
    },
    storage: {
      session: {
        get: vi.fn(async (key: string) => ({ [key]: sessionStore[key] })),
        set: vi.fn(async (obj: Record<string, unknown>) => { Object.assign(sessionStore, obj); }),
        remove: vi.fn(async (key: string) => { delete sessionStore[key]; }),
      },
    },
  };
}

beforeEach(() => {
  _resetHistoryProducerForTests();
});

describe('history producer (alarm-based)', () => {
  it('coalesces multiple visits to the same URL — alarm fires once, enqueues one job', async () => {
    const b = fakeBrowser();
    installHistoryListeners(b as unknown as Parameters<typeof installHistoryListeners>[0]);
    await b._fireVisit({ url: 'https://a.com/', title: 'A' });
    await b._fireVisit({ url: 'https://a.com/', title: 'A' });
    await b._fireVisit({ url: 'https://a.com/', title: 'A' });
    // Alarm name is stable so browser deduplicates; simulate single fire.
    const alarmName = (b.alarms.create as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
    await b._fireAlarm(alarmName);
    const pending = await jobs.pending();
    expect(pending.filter((p) => p.type === 'index-history').length).toBe(1);
  });

  it('increments visitCount for existing canonical URLs and does not create alarm', async () => {
    await items.upsert({
      id: 'history-x', source: 'history', url: 'https://a.com/', title: 'A',
      createdAt: 1, lastVisitAt: 1, visitCount: 1,
    });
    const b = fakeBrowser();
    installHistoryListeners(b as unknown as Parameters<typeof installHistoryListeners>[0]);
    await b._fireVisit({ url: 'https://a.com/', title: 'A' });
    const row = await items.getByCanonicalUrl('https://a.com/');
    expect(row?.visitCount).toBe(2);
    expect(b.alarms.create).not.toHaveBeenCalled();
    const pending = await jobs.pending();
    expect(pending.filter((p) => p.type === 'index-history').length).toBe(0);
  });
});
