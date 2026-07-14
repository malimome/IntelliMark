import { items } from '../storage/items.js';
import { vectors } from '../storage/vectors.js';
import { budget } from '../storage/budget.js';
import { jobs } from '../storage/jobs.js';
import { embedIndex } from '../models/router.js';
import { NotImplementedError } from '../storage/snippets.js';
import type { Item, Source } from '../shared/item-types.js';
import type { JobType } from '../shared/job-types.js';
import { CONFIG } from '../shared/config.js';
import { type LexIndex } from '../query/lex.js';
import { saveLex } from '../storage/lex.js';

export type IndexPayload = {
  id: string;
  url: string;
  title: string;
  source?: Source;
  folderPath?: string[];
  tags?: string[];
  createdAt?: number;
  lastVisitAt?: number;
  visitCount?: number;
};

// Module-scope lex singleton shared across all handler invocations.
// Set at boot (Task 8); skipped gracefully until then.
let sharedLex: LexIndex | undefined;

export function setSharedLex(lex: LexIndex | undefined): void {
  sharedLex = lex;
}

export function getSharedLex(): LexIndex | undefined {
  return sharedLex;
}

async function hashString(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function indexItem(source: Source, payload: IndexPayload): Promise<void> {
  // Fetch existing stored item to preserve tags/createdAt on re-index.
  const existing = await items.getById(payload.id);

  const [vec] = await embedIndex([payload.title]);
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) sumSq += vec[i] * vec[i];
  const norm = Math.sqrt(sumSq);
  const hash = await hashString(`${CONFIG.MODEL_ID}:${payload.title}`);
  await vectors.getOrPut(hash, vec, norm, CONFIG.MODEL_ID);
  const now = Date.now();
  const row: Omit<Item, 'canonicalUrl' | 'domain'> = {
    id: payload.id,
    source,
    url: payload.url,
    title: payload.title,
    folderPath: payload.folderPath,
    tags: payload.tags?.length ? payload.tags : (existing?.tags?.length ? existing.tags : undefined),
    createdAt: payload.createdAt ?? existing?.createdAt ?? now,
    lastVisitAt: payload.lastVisitAt,
    visitCount: payload.visitCount ?? 0,
    vectorHash: hash,
    byteSize: (payload.title.length + payload.url.length) * 2 + 1024,
  };
  const item = await items.upsert(row);
  if (sharedLex) {
    sharedLex.add({ id: item.id, title: item.title, url: item.url, tags: item.tags });
    await saveLex(sharedLex.serialize());
  } else {
    console.warn('[handlers] shared lex not yet initialised — skipping lex update for', item.id);
  }

  // Enqueue autotag job for new bookmarks when the AUTOTAG feature is enabled.
  if (source === 'bookmark') {
    const { getFeatureFlag } = await import('../shared/features.js');
    if (await getFeatureFlag('AUTOTAG')) {
      await jobs.enqueue({ type: 'autotag', payload: { itemId: item.id } });
    }
  }
}

export const handlers: Record<JobType, (payload: unknown) => Promise<unknown>> = {
  'index-bookmark': (p) => indexItem('bookmark', p as IndexPayload),
  'index-history': (p) => indexItem('history', p as IndexPayload),
  'index-tab': (p) => indexItem('tab', p as IndexPayload),
  'delete-item': async (p) => {
    const id = (p as { id: string }).id;
    await items.delete(id);
    if (sharedLex) {
      sharedLex.remove(id);
      await saveLex(sharedLex.serialize());
    } else {
      console.warn('[handlers] shared lex not yet initialised — skipping lex remove for', id);
    }
  },
  'lru-sweep': async () => {
    const report = await budget.sweep({});
    const lex = getSharedLex();
    if (lex && report.evictedItemIds.length > 0) {
      for (const id of report.evictedItemIds) lex.remove(id);
      await saveLex(lex.serialize());
    }
  },
  'snippet-opportunistic': async () => { throw new NotImplementedError('Phase 3+'); },
  'autotag': async (payload) => {
    const { itemId } = payload as { itemId: string };
    const item = await items.getById(itemId);
    if (!item) return { tags: [] };

    const { getFeatureFlag } = await import('../shared/features.js');
    if (!await getFeatureFlag('AUTOTAG')) return { tags: [] };

    const { getRemoteConfig } = await import('../storage/remote-config.js');
    const cfg = await getRemoteConfig();
    if (!cfg) return { tags: [] };

    const { getRemoteApiKey } = await import('../storage/settings-secret.js');
    const key = await getRemoteApiKey(cfg.provider);
    if (!key) return { tags: [] };

    const { snippets } = await import('../storage/snippets.js');
    const snippet = await snippets.getByItemId(itemId);
    const snippetText = snippet?.chunks?.[0]?.text?.slice(0, 800) ?? null;

    const { createRemoteClient } = await import('../models/remote.js');
    const client = createRemoteClient({ ...cfg, apiKey: key });
    const tags = await client.tag(item.title ?? '', item.url, snippetText);

    // Merge with existing (dedup), keep max 8, drop empties
    const merged = Array.from(new Set([...(item.tags ?? []), ...tags])).filter(Boolean).slice(0, 8);
    await items.upsert({ ...item, tags: merged });

    // Refresh lex entry so tag:foo queries work immediately
    const lex = getSharedLex();
    if (lex) lex.add({ id: item.id, title: item.title, url: item.url, tags: merged });

    return { tags: merged };
  },
  'reembed': async () => { throw new NotImplementedError('Phase 3+'); },
};
