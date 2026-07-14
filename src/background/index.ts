import { browser } from '../platform/index.js';
import { log } from '../shared/log.js';
import { registerHandler, startRpcServer, setReadyBarrier } from './rpc.js';
import { installBookmarksListeners } from '../indexer/producers/bookmarks.js';
import { installHistoryListeners } from '../indexer/producers/history.js';
import { installTabsListeners } from '../indexer/producers/tabs.js';
import { installAlarms } from '../indexer/alarms.js';
import { runBulkPassIfNeeded } from '../indexer/bulk-pass.js';
import { startIndexerLoop } from '../indexer/worker-loop.js';
import { registerDebugHandlers } from './debug-rpc.js';
import { setWorkerFactory } from '../models/local.js';
import { refreshModelId } from '../models/router.js';
import { loadLex } from '../storage/lex.js';
import { createLex } from '../query/lex.js';
import { loadDot } from '../query/dot-wasm.js';
import { initEngine, search } from '../query/engine.js';
import { getSharedLex, setSharedLex } from '../indexer/handlers.js';
import { installOmnibox } from './omnibox.js';
import { installStartupWarm } from './warm.js';
import { installOpportunisticSnippet } from '../indexer/producers/opportunistic-snippet.js';
import { installBulkCrawl } from '../indexer/producers/bulk-crawl.js';
import { installSidebarContext } from './sidebar-context.js';
import * as migration from './migration.js';
import * as actions from './actions.js';
import * as wizard from './wizard.js';
import * as settings from './settings.js';
import * as rebuild from './rebuild.js';
import { meta, META_KEYS } from '../storage/meta.js';
import { snippets } from '../storage/snippets.js';
import { registerSidebarHandlers } from './sidebar-handlers.js';
import { registerTabDedupHandlers } from './tab-dedup-handlers.js';
import * as profileIo from './profile-io.js';
import { getRemoteConfig, setRemoteConfig } from '../storage/remote-config.js';
import { getRemoteApiKey, setRemoteApiKey, clearRemoteApiKey, hasRemoteApiKey } from '../storage/settings-secret.js';
import { createRemoteClient } from '../models/remote.js';
import { getFeatureFlag, setFeatureFlag } from '../shared/features.js';

declare const __E2E__: boolean;

let started = false;
let readyResolve!: () => void;
let readyReject!: (err: unknown) => void;

/** Resolves when bootstrap() has fully completed (engine initialised, RPCs registered).
 *  Rejects if bootstrap encounters an unrecoverable error. */
export const ready: Promise<void> = new Promise<void>((res, rej) => {
  readyResolve = res;
  readyReject = rej;
});

async function bootstrap(): Promise<void> {
  if (started) return;
  started = true;

  try {
    registerHandler('ping', async () => 'pong');
    registerDebugHandlers(registerHandler);
    setReadyBarrier(ready);
    startRpcServer();

    installBookmarksListeners();
    installHistoryListeners();
    installTabsListeners();
    void installAlarms();

    // Load persisted lex; create fresh if none stored yet.
    const bytes = await loadLex();
    const lex = createLex();
    if (bytes) lex.deserialize(bytes);

    // Load dot-product function (WASM SIMD or JS fallback).
    const dot = await loadDot();

    // Wire query engine singletons.
    initEngine({
      lex,
      dot,
      getSettings: async () => {
        const s = await settings.searchSettingsGet();
        return { scoreFloor: s.scoreFloor, halflifeDays: s.halflifeDays };
      },
    });

    // Share the lex instance with the indexer so writes keep it in sync.
    setSharedLex(lex);

    // Refresh router model-id cache now that meta/secrets are accessible.
    await refreshModelId();

    // Register Phase-2 RPC handlers.
    registerHandler('search', async (raw) => search(raw as string));
    registerHandler('smart-open', async (id) => actions.smartOpen(id as string));
    registerHandler('open-in-background', async (ids) => actions.openInBackground(ids as string[]));
    registerHandler('top-domains', async (n) => actions.topDomains(n as number));
    registerHandler('top-folders', async (n) => actions.topFolders(n as number));
    registerHandler('migrate-rebuild', async () => migration.runMigration());
    registerHandler('dismiss-banner', async () => migration.dismissBanner());
    registerHandler('banner-state', async () =>
      (await migration.getBannerState()) ? 'migrate' : undefined,
    );
    registerHandler('force-navigate', async (id) => actions.forceNavigate(id as string));
    registerHandler('wizard-bookmark-count', async () => wizard.getBookmarkCount());
    registerHandler('wizard-start-index', async () => wizard.startBulkIndex());

    // Settings RPCs (T15)
    registerHandler('sources-get', async () => settings.sourcesGet());
    registerHandler('sources-toggle', async (source, enabled) =>
      settings.sourcesToggle(source as import('../shared/item-types.js').Source, enabled as boolean));
    registerHandler('storage-usage', async () => settings.storageUsage());
    registerHandler('storage-set-budget', async (bytes) => settings.storageSetBudget(bytes as number));
    registerHandler('clear-all', async () => settings.clearAll());
    registerHandler('search-settings-get', async () => settings.searchSettingsGet());
    registerHandler('search-settings-set', async (patch) =>
      settings.searchSettingsSet(patch as Partial<{ scoreFloor: number; halflifeDays: number; historyInZeroState: boolean }>));
    // T9: detailed storage + rebuild RPCs
    registerHandler('storage-usage-detailed', async () => settings.storageUsageDetailed());
    registerHandler('rebuild-lex', async () => rebuild.rebuildLex());
    registerHandler('rebuild-vectors', async () => rebuild.rebuildVectors());
    registerHandler('clear-history-index', async () => rebuild.clearHistoryIndex());

    // T10: export / import profile RPCs
    registerHandler('export-profile', async () => {
      const dump = await profileIo.dumpProfile();
      return { json: JSON.stringify(dump) };
    });
    registerHandler('import-profile', async (json, merge) => {
      const dump = JSON.parse(json as string) as profileIo.ProfileDump;
      return profileIo.loadProfile(dump, { merge: (merge as boolean | undefined) });
    });

    // T5 (P4): remote model configuration RPCs
    registerHandler('remote-config-get', async () => {
      const cfg = await getRemoteConfig();
      if (!cfg) return null;
      const hasKey = await hasRemoteApiKey(cfg.provider);
      return { ...cfg, hasKey };
    });
    registerHandler('remote-config-set', async (patch) => {
      await setRemoteConfig(patch as import('../storage/remote-config.js').StoredRemoteConfig);
      await refreshModelId();
    });
    registerHandler('remote-key-set', async (provider, key) => {
      await setRemoteApiKey(
        provider as import('../storage/settings-secret.js').RemoteProvider,
        key as string,
      );
      await refreshModelId();
    });
    registerHandler('remote-key-clear', async (provider) => {
      await clearRemoteApiKey(provider as import('../storage/settings-secret.js').RemoteProvider);
      await refreshModelId();
    });
    registerHandler('remote-test-connection', async () => {
      const cfg = await getRemoteConfig();
      if (!cfg) return { ok: false, latencyMs: 0, error: 'not-configured' };
      const apiKey = await getRemoteApiKey(cfg.provider);
      if (!apiKey) return { ok: false, latencyMs: 0, error: 'not-configured' };
      const ctrl = new AbortController();
      const timeoutId = setTimeout(() => ctrl.abort(), 10_000);
      try {
        return await createRemoteClient({ ...cfg, apiKey }).testConnection(ctrl.signal);
      } finally {
        clearTimeout(timeoutId);
      }
    });
    // T5 (P4): feature-flag RPCs
    registerHandler('feature-flag-get', async (name) => {
      return getFeatureFlag(name as import('../shared/config.js').FeatureName);
    });
    registerHandler('feature-flag-set', async (name, enabled) => {
      await setFeatureFlag(
        name as import('../shared/config.js').FeatureName,
        enabled as boolean,
      );
      if (name === 'REMOTE_MODEL') {
        await refreshModelId();
      }
    });

    // T8: autotag manual trigger RPC
    registerHandler('autotag-run-once', async (itemId) => {
      const { handlers } = await import('../indexer/handlers.js');
      return handlers['autotag']({ itemId }) as Promise<{ tags: string[] }>;
    });

    // Snippet RPCs (T6/T8)
    // snippet-set-enabled and snippet-set-opportunistic are registered by installOpportunisticSnippet() below.
    registerHandler('snippet-get-status', async () => {
      const enabled = (await meta.get<boolean>(META_KEYS.SNIPPET_ENABLED)) ?? false;
      const opportunistic = (await meta.get<boolean>(META_KEYS.SNIPPET_OPPORTUNISTIC_ENABLED)) ?? false;
      const all = await snippets.getAll();
      const total = all.length;
      const unfetchable = all.filter((s) => s.status === 'unfetchable').length;
      return { enabled, opportunistic, total, unfetchable };
    });

    installOmnibox();
    installStartupWarm();
    installOpportunisticSnippet();
    installBulkCrawl();
    installSidebarContext();

    // Sidebar RPCs (T11)
    registerSidebarHandlers(registerHandler);

    // Sidebar enable/disable RPCs (T12)
    registerHandler('sidebar-set-enabled', async (enabled) => {
      await meta.set(META_KEYS.SIDEBAR_ENABLED, enabled as boolean);
    });
    registerHandler('sidebar-get-enabled', async () => {
      return (await meta.get<boolean>(META_KEYS.SIDEBAR_ENABLED)) ?? false;
    });

    // P4-T9: semantic tab dedup RPCs
    registerTabDedupHandlers(registerHandler);

    // Fire-and-forget: sets meta flag if legacy bookmarks_index blob found.
    void migration.checkMigration();

    // E2E-only test seeding RPC — stripped from production bundles via tree-shaking
    // when __E2E__ is false (esbuild dead-code elimination).
    if (__E2E__) {
      registerHandler('e2e-seed', async () => {
        const { items } = await import('../storage/items.js');
        const { E2E_SEED_ITEMS } = await import('../e2e/seed-data.js');
        const sharedLex = getSharedLex();
        for (const input of E2E_SEED_ITEMS) {
          const saved = await items.upsert(input);
          sharedLex?.add({ id: saved.id, title: saved.title, url: saved.url });
        }
        return { seeded: E2E_SEED_ITEMS.length };
      });
    }

    setWorkerFactory(() => new Worker(new URL('../models/worker.js', import.meta.url), { type: 'module' }) as unknown as import('../models/protocol.js').WorkerLike);
    startIndexerLoop();

    log.info('background bootstrapped');
    readyResolve();
  } catch (err) {
    log.error('[background] bootstrap failed', { err: String(err) });
    readyReject(err);
  }
}

browser.runtime.onInstalled.addListener((details) => {
  log.info('installed', { reason: details.reason });
  if (details.reason === 'install') {
    void browser.tabs.create({ url: browser.runtime.getURL('ui/onboarding/index.html') });
  } else {
    void runBulkPassIfNeeded();
  }
});
browser.runtime.onStartup?.addListener?.(() => {
  log.info('startup');
  void runBulkPassIfNeeded();
});

void bootstrap().catch((err) => log.error('[background] bootstrap unexpected error', { err: String(err) }));

