import type { RpcRequest, RpcResponse } from './types.js';
export type { RpcRequest, RpcResponse };

/** Message sent from the snippet content-script to the background. */
export type SnippetExtractedMessage = {
  type: 'snippet-extracted';
  payload: {
    url: string;
    extracted: import('../indexer/extract.js').Extracted | null;
    error?: string;
  };
};

/** Union of all broadcast (non-RPC) messages from content scripts. */
export type ContentScriptMessages = SnippetExtractedMessage;

export function isRpcRequest(x: unknown): x is RpcRequest {
  return typeof x === 'object' && x !== null
    && typeof (x as RpcRequest).method === 'string'
    && Array.isArray((x as RpcRequest).args);
}

/**
 * Typed method registry — used by the popup client (Task 9) for compile-time
 * safety. Existing debug handlers stay untyped for now.
 */
export interface RpcMethodMap {
  ping: { args: []; result: string };
  search: { args: [raw: string]; result: import('../query/engine.js').SearchResponse };
  'smart-open': { args: [id: string]; result: { action: 'switched' | 'navigated'; tabId: number } };
  'open-in-background': { args: [ids: string[]]; result: { opened: number } };
  'top-domains': { args: [n: number]; result: string[] };
  'top-folders': { args: [n: number]; result: string[] };
  'migrate-rebuild': { args: []; result: { enqueued: number } };
  'dismiss-banner': { args: []; result: void };
  'banner-state': { args: []; result: 'migrate' | undefined };
  'force-navigate': { args: [id: string]; result: { tabId: number } };
  'wizard-bookmark-count': { args: []; result: number };
  'wizard-start-index': { args: []; result: { enqueued: number } };
  'sources-toggle': { args: [source: import('../shared/item-types.js').Source, enabled: boolean]; result: void };
  'sources-get': { args: []; result: Record<import('../shared/item-types.js').Source, boolean> };
  'storage-usage': { args: []; result: { items: number; vectors: number; snippets: number; totalBytes: number; budgetBytes: number } };
  'storage-set-budget': { args: [bytes: number]; result: void };
  'clear-all': { args: []; result: void };
  'search-settings-get': { args: []; result: { scoreFloor: number; halflifeDays: number; historyInZeroState: boolean } };
  'search-settings-set': { args: [patch: Partial<{ scoreFloor: number; halflifeDays: number; historyInZeroState: boolean }>]; result: void };
  /** E2E-only: seeds test data; present only in builds with __E2E__=true. */
  'e2e-seed': { args: []; result: { seeded: number } };
  // T5: snippet capture RPCs (handlers registered in T6/T8)
  'snippet-set-enabled': { args: [enabled: boolean]; result: void };
  'snippet-set-opportunistic': { args: [enabled: boolean]; result: void };
  'snippet-get-status': { args: []; result: { enabled: boolean; opportunistic: boolean; total: number; unfetchable: number } };
  // T7: bulk crawl RPCs (handlers registered via installBulkCrawl)
  'crawl-start': { args: []; result: { total: number } };
  'crawl-pause': { args: []; result: void };
  'crawl-cancel': { args: []; result: void };
  'crawl-progress': { args: []; result: import('../indexer/producers/bulk-crawl.js').CrawlProgress };
  // T11: sidebar RPCs (handlers registered in T11)
  'sidebar-context-get': { args: []; result: { url: string | null } };
  'sidebar-similar': { args: [url: string]; result: { items: Array<{ id: string; title: string; url: string; score: number }> } };
  // T12: sidebar enable/disable (handlers registered in T12)
  'sidebar-set-enabled': { args: [enabled: boolean]; result: void };
  'sidebar-get-enabled': { args: []; result: boolean };
  // P4-T9: semantic tab dedup
  'tab-dedup-detect': { args: []; result: import('../query/tab-dedup.js').Cluster[] };
  'tab-dedup-close': { args: [tabIds: number[]]; result: { closed: number } };
  // T9: detailed storage + rebuild RPCs
  'storage-usage-detailed': { args: []; result: {
    totalBytes: number;
    budgetBytes: number;
    items: { count: number; bytes: number };
    vectors: { count: number; bytes: number };
    snippets: { count: number; bytes: number };
    lex: { bytes: number };
    meta: { bytes: number };
    jobs: { count: number; bytes: number };
  }};
  'rebuild-lex': { args: []; result: { enqueued: number } };
  'rebuild-vectors': { args: []; result: { enqueued: number } };
  'clear-history-index': { args: []; result: { removed: number } };
  // T10: export / import profile
  'export-profile': { args: []; result: { json: string } };
  'import-profile': { args: [json: string, merge?: boolean]; result: { items: number; vectors: number; snippets: number; skipped: number; reembedEnqueued: number } };
  // T5 (P4): remote model configuration + feature flags
  'remote-config-get': { args: []; result: { provider: import('../storage/settings-secret.js').RemoteProvider; baseUrl: string; embedModel: string; chatModel: string; hasKey: boolean } | null };
  'remote-config-set': { args: [patch: { provider?: import('../storage/settings-secret.js').RemoteProvider; baseUrl?: string; embedModel?: string; chatModel?: string }]; result: void };
  'remote-key-set': { args: [provider: import('../storage/settings-secret.js').RemoteProvider, key: string]; result: void };
  'remote-key-clear': { args: [provider: import('../storage/settings-secret.js').RemoteProvider]; result: void };
  'remote-test-connection': { args: []; result: { ok: boolean; latencyMs: number; error?: string } };
  'feature-flag-get': { args: [name: import('../shared/config.js').FeatureName]; result: boolean };
  'feature-flag-set': { args: [name: import('../shared/config.js').FeatureName, enabled: boolean]; result: void };
  // T8: autotag manual trigger
  'autotag-run-once': { args: [itemId: string]; result: { tags: string[] } };
}
