import { browser } from '../platform/index.js';
import { log } from '../shared/log.js';
import { registerHandler, startRpcServer } from './rpc.js';
import { installBookmarksListeners } from '../indexer/producers/bookmarks.js';
import { installHistoryListeners } from '../indexer/producers/history.js';
import { installTabsListeners } from '../indexer/producers/tabs.js';
import { installAlarms } from '../indexer/alarms.js';
import { runBulkPassIfNeeded } from '../indexer/bulk-pass.js';
import { startIndexerLoop } from '../indexer/worker-loop.js';
import { registerDebugHandlers } from './debug-rpc.js';
import { setWorkerFactory } from '../models/local.js';

let started = false;

function bootstrap(): void {
  if (started) return;
  started = true;

  registerHandler('ping', async () => 'pong');
  registerDebugHandlers(registerHandler);
  startRpcServer();

  installBookmarksListeners();
  installHistoryListeners();
  installTabsListeners();
  void installAlarms();

  setWorkerFactory(() => new Worker(new URL('../models/worker.js', import.meta.url), { type: 'module' }) as unknown as import('../models/protocol.js').WorkerLike);
  startIndexerLoop();

  log.info('background bootstrapped');
}

browser.runtime.onInstalled.addListener(() => {
  log.info('installed');
  void runBulkPassIfNeeded();
});
browser.runtime.onStartup?.addListener?.(() => {
  log.info('startup');
  void runBulkPassIfNeeded();
});

bootstrap();
