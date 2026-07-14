import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../src/platform/index.js', () => ({ browser: {} }));

import {
  installHistoryListeners,
  _resetHistoryProducerForTests,
} from '../../../../src/indexer/producers/history.js';
import { jobs } from '../../../../src/storage/jobs.js';

type AlarmListener = (alarm: { name: string }) => void | Promise<void>;

function makeFakeBrowser() {
  const visitListeners: Array<(item: { url: string; title?: string }) => void | Promise<void>> = [];
  const alarmListeners: AlarmListener[] = [];
  const sessionStore: Record<string, unknown> = {};

  return {
    _fireVisit: async (item: { url: string; title?: string }) => {
      await Promise.all(visitListeners.map((f) => f(item)));
    },
    _fireAlarm: async (name: string) => {
      await Promise.all(alarmListeners.map((f) => f({ name })));
    },
    _sessionStore: sessionStore,
    history: {
      onVisited: {
        addListener: (f: (i: { url: string; title?: string }) => void) => visitListeners.push(f),
      },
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

type BrowserParam = Parameters<typeof installHistoryListeners>[0];

beforeEach(() => {
  _resetHistoryProducerForTests();
});

describe('history producer — alarm-based debounce', () => {
  it('single visit → alarms.create and storage.session.set called with correct payload', async () => {
    const b = makeFakeBrowser();
    installHistoryListeners(b as unknown as BrowserParam);

    await b._fireVisit({ url: 'https://example.com/page', title: 'Example Page' });

    expect(b.alarms.create).toHaveBeenCalledTimes(1);
    const [alarmName, alarmOpts] = (b.alarms.create as ReturnType<typeof vi.fn>).mock.calls[0] as [string, { when: number }];
    expect(alarmName).toMatch(/^history-debounce:/);
    expect(alarmOpts.when).toBeGreaterThan(Date.now());

    expect(b.storage.session.set).toHaveBeenCalledTimes(1);
    const setArg = (b.storage.session.set as ReturnType<typeof vi.fn>).mock.calls[0][0] as Record<string, unknown>;
    const storageKey = `history-pending:${alarmName}`;
    const payload = setArg[storageKey] as { title: string; url: string; canonicalUrl: string; dueAt: number };
    expect(payload.title).toBe('Example Page');
    expect(payload.url).toBe('https://example.com/page');
    expect(payload.canonicalUrl).toBeTruthy();
    expect(payload.dueAt).toBeGreaterThan(Date.now());
  });

  it('two rapid visits to same url → alarms.create called twice with same name (browser deduplicates), storage updated', async () => {
    const b = makeFakeBrowser();
    installHistoryListeners(b as unknown as BrowserParam);

    await b._fireVisit({ url: 'https://example.com/', title: 'First' });
    await b._fireVisit({ url: 'https://example.com/', title: 'Second' });

    const createMock = b.alarms.create as ReturnType<typeof vi.fn>;
    expect(createMock).toHaveBeenCalledTimes(2);
    const [name1] = createMock.mock.calls[0] as [string];
    const [name2] = createMock.mock.calls[1] as [string];
    expect(name1).toBe(name2); // same URL → same alarm name

    // Latest title should win in session storage.
    const storageKey = `history-pending:${name1}`;
    const entry = b._sessionStore[storageKey] as { title: string };
    expect(entry.title).toBe('Second');
  });

  it('alarm fires → job enqueued with correct payload, session entry cleared', async () => {
    const b = makeFakeBrowser();
    installHistoryListeners(b as unknown as BrowserParam);

    await b._fireVisit({ url: 'https://example.com/doc', title: 'Doc' });

    const alarmName = (b.alarms.create as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    // Confirm session entry exists before firing.
    expect(b._sessionStore[`history-pending:${alarmName}`]).toBeDefined();

    await b._fireAlarm(alarmName);

    // Session entry must be cleared.
    expect(b.storage.session.remove).toHaveBeenCalledWith(`history-pending:${alarmName}`);

    // Job must be enqueued.
    const pending = await jobs.pending();
    const histJobs = pending.filter((j) => j.type === 'index-history');
    expect(histJobs.length).toBe(1);
    const p = histJobs[0].payload as { url: string; title: string; visitCount: number };
    expect(p.url).toBe('https://example.com/doc');
    expect(p.title).toBe('Doc');
    expect(p.visitCount).toBe(1);
  });

  it('unrelated alarm name is ignored', async () => {
    const b = makeFakeBrowser();
    installHistoryListeners(b as unknown as BrowserParam);

    await b._fireAlarm('lru-sweep');

    const pending = await jobs.pending();
    expect(pending.filter((j) => j.type === 'index-history').length).toBe(0);
    expect(b.storage.session.get).not.toHaveBeenCalled();
  });

  it('alarm listener registered exactly once even if installHistoryListeners runs twice', async () => {
    const b = makeFakeBrowser();
    installHistoryListeners(b as unknown as BrowserParam);
    installHistoryListeners(b as unknown as BrowserParam); // second call — should not add a second listener

    await b._fireVisit({ url: 'https://once.com/', title: 'Once' });
    const alarmName = (b.alarms.create as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    await b._fireAlarm(alarmName);

    // Despite two installHistoryListeners calls, only one job should be enqueued.
    const pending = await jobs.pending();
    expect(pending.filter((j) => j.type === 'index-history').length).toBe(1);
  });
});
