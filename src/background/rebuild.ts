import { items } from '../storage/items.js';
import { vectors } from '../storage/vectors.js';
import { snippets } from '../storage/snippets.js';
import { jobs } from '../storage/jobs.js';
import { getSharedLex } from '../indexer/handlers.js';
import { saveLex } from '../storage/lex.js';

/**
 * Clears the in-memory lex singleton and re-adds every item (plus its first
 * snippet chunk for searchability). Persists the result. Returns the number
 * of items re-indexed.
 */
export async function rebuildLex(): Promise<{ enqueued: number }> {
  const lex = getSharedLex();
  if (!lex) return { enqueued: 0 };

  lex.clear();
  const allItems = await items.query({});
  for (const item of allItems) {
    lex.add({ id: item.id, title: item.title, url: item.url, tags: item.tags });
    const snippet = await snippets.getByItemId(item.id);
    if (snippet) {
      lex.addSnippetText(item.id, snippet.chunks[0]?.text?.slice(0, 500) ?? '');
    }
  }
  await saveLex(lex.serialize());
  return { enqueued: allItems.length };
}

/**
 * Enqueues one `reembed` job per item and one per snippet chunk.
 * Returns total jobs enqueued.
 */
export async function rebuildVectors(): Promise<{ enqueued: number }> {
  const allItems = await items.query({});
  let count = 0;
  for (const item of allItems) {
    await jobs.enqueue({ type: 'reembed', payload: { id: item.id } });
    count++;
    const snippet = await snippets.getByItemId(item.id);
    if (snippet) {
      for (const chunk of snippet.chunks) {
        await jobs.enqueue({ type: 'reembed', payload: { id: item.id, chunkIndex: chunk.index } });
        count++;
      }
    }
  }
  return { enqueued: count };
}

/**
 * Deletes all items with `source === 'history'` and their associated
 * vectors, snippets, and lex entries. Returns the number of items removed.
 */
export async function clearHistoryIndex(): Promise<{ removed: number }> {
  const historyItems = await items.query({ source: 'history' });
  const lex = getSharedLex();
  let count = 0;
  for (const item of historyItems) {
    await items.delete(item.id);
    if (item.vectorHash) await vectors.delete(item.vectorHash);
    await snippets.deleteByItemId(item.id);
    if (lex) lex.remove(item.id);
    count++;
  }
  if (lex && count > 0) await saveLex(lex.serialize());
  return { removed: count };
}
