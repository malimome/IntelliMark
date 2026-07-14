import { items } from '../storage/items.js';
import { vectors } from '../storage/vectors.js';
import { budget } from '../storage/budget.js';
import { embedIndex } from '../models/router.js';
import { NotImplementedError } from '../storage/snippets.js';
import type { Item, Source } from '../shared/item-types.js';
import type { JobType } from '../shared/job-types.js';
import { CONFIG } from '../shared/config.js';

export type IndexPayload = {
  id: string;
  url: string;
  title: string;
  source?: Source;
  folderPath?: string[];
  createdAt?: number;
  lastVisitAt?: number;
  visitCount?: number;
};

async function hashString(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function indexItem(source: Source, payload: IndexPayload): Promise<void> {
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
    createdAt: payload.createdAt ?? now,
    lastVisitAt: payload.lastVisitAt,
    visitCount: payload.visitCount ?? 0,
    vectorHash: hash,
    byteSize: (payload.title.length + payload.url.length) * 2 + 1024,
  };
  await items.upsert(row);
}

export const handlers: Record<JobType, (payload: unknown) => Promise<void>> = {
  'index-bookmark': (p) => indexItem('bookmark', p as IndexPayload),
  'index-history': (p) => indexItem('history', p as IndexPayload),
  'index-tab': (p) => indexItem('tab', p as IndexPayload),
  'delete-item': async (p) => { await items.delete((p as { id: string }).id); },
  'lru-sweep': async () => { await budget.sweep({}); },
  'snippet-opportunistic': async () => { throw new NotImplementedError('Phase 3+'); },
  'autotag': async () => { throw new NotImplementedError('Phase 3+'); },
  'reembed': async () => { throw new NotImplementedError('Phase 3+'); },
};
