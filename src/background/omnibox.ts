import { browser } from '../platform/index.js';
import { search } from '../query/engine.js';
import { smartOpen } from './actions.js';
import { QUERY_DEBOUNCE_MS } from '../shared/config.js';
import { log } from '../shared/log.js';

export function installOmnibox(): void {
  if (!browser.omnibox?.onInputChanged?.addListener) {
    log.warn('[omnibox] browser.omnibox not available — skipping');
    return;
  }

  let debounceTimer: ReturnType<typeof setTimeout> | undefined;

  browser.omnibox.onInputChanged.addListener((text, suggest) => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      void search(text, { limit: 6 })
        .then((resp) => {
          suggest(
            resp.results.map((r) => ({
              content: r.id,
              description: `${r.title} — ${r.url}`,
            })),
          );
        })
        .catch((err: unknown) =>
          log.error('[omnibox] search failed', { err: String(err) }),
        );
    }, QUERY_DEBOUNCE_MS);
  });

  browser.omnibox.onInputEntered.addListener((content) => {
    void smartOpen(content).catch((err: unknown) =>
      log.error('[omnibox] smartOpen failed', { err: String(err) }),
    );
  });
}
