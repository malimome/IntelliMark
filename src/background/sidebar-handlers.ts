import { meta, META_KEYS } from '../storage/meta.js';
import { items } from '../storage/items.js';
import { vectors, decodeFp16 } from '../storage/vectors.js';
import { canonicalize } from '../indexer/canonicalize.js';
import { getSharedLex } from '../indexer/handlers.js';

export interface SimilarItem {
  id: string;
  title: string;
  url: string;
  score: number;
}

function dotProduct(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

export async function sidebarContextGet(): Promise<{ url: string | null }> {
  const url = (await meta.get<string>(META_KEYS.SIDEBAR_CONTEXT_URL)) ?? null;
  return { url };
}

export async function sidebarSimilar(url: string): Promise<{ items: SimilarItem[] }> {
  const TOP_K = 10;

  let canonicalUrl: string;
  try {
    ({ canonicalUrl } = canonicalize(url));
  } catch {
    return { items: [] };
  }

  const queryItem = await items.getByCanonicalUrl(canonicalUrl);

  if (queryItem?.vectorHash) {
    const queryVecRow = await vectors.get(queryItem.vectorHash);
    if (queryVecRow) {
      const queryVec = decodeFp16(queryVecRow.bytes);
      const allItems = await items.query();

      const scored: { item: (typeof allItems)[0]; score: number }[] = [];
      await Promise.all(
        allItems.map(async (item) => {
          if (item.id === queryItem.id || !item.vectorHash) return;
          const row = await vectors.get(item.vectorHash);
          if (!row) return;
          const vec = decodeFp16(row.bytes);
          const score = dotProduct(queryVec, vec);
          if (score > 0) scored.push({ item, score });
        }),
      );

      scored.sort((a, b) => b.score - a.score);
      return {
        items: scored.slice(0, TOP_K).map(({ item, score }) => ({
          id: item.id,
          title: item.title,
          url: item.url,
          score,
        })),
      };
    }
  }

  // Lex fallback: search by title
  const lex = getSharedLex();
  const queryText = queryItem?.title ?? url;
  if (lex && queryText) {
    const hits = lex.search(queryText, TOP_K + 1);
    const filtered = hits.filter((h) => h.id !== queryItem?.id).slice(0, TOP_K);
    const allItems = await items.query();
    const itemMap = new Map(allItems.map((i) => [i.id, i]));
    return {
      items: filtered
        .map((h) => {
          const item = itemMap.get(h.id);
          if (!item) return null;
          return { id: item.id, title: item.title, url: item.url, score: h.score };
        })
        .filter((x): x is SimilarItem => x !== null),
    };
  }

  return { items: [] };
}

export function registerSidebarHandlers(
  registerHandler: (method: string, handler: (...args: unknown[]) => Promise<unknown>) => void,
): void {
  registerHandler('sidebar-context-get', async () => sidebarContextGet());
  registerHandler('sidebar-similar', async (url) => sidebarSimilar(url as string));
}
