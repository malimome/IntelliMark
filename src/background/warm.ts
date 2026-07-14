import { browser } from '../platform/index.js';
import { embedQuery } from '../models/router.js';
import { log } from '../shared/log.js';

export function installStartupWarm(): void {
  if (!browser.runtime.onStartup?.addListener) {
    log.warn('[warm] runtime.onStartup not available — skipping warm-up');
    return;
  }
  browser.runtime.onStartup.addListener(() => {
    void embedQuery('warm').catch((err: unknown) =>
      log.error('[warm] startup embed failed', { err: String(err) }),
    );
  });
}
