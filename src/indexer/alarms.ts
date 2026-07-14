import { browser as defaultBrowser } from '../platform/index.js';
import { jobs } from '../storage/jobs.js';
import { log } from '../shared/log.js';

type Browser = typeof defaultBrowser;

export const LRU_SWEEP_ALARM = 'lru-sweep';

let installed = false;

export function _resetAlarmsForTests(): void {
  installed = false;
}

export async function installAlarms(b: Browser = defaultBrowser): Promise<void> {
  if (installed) return;
  installed = true;
  const existing = await b.alarms.get(LRU_SWEEP_ALARM);
  if (!existing) b.alarms.create(LRU_SWEEP_ALARM, { periodInMinutes: 24 * 60 });
  b.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name !== LRU_SWEEP_ALARM) return;
    await jobs.enqueue({ type: 'lru-sweep', payload: {} });
  });
  log.info('alarms installed');
}
