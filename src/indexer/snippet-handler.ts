import { canonicalize } from './canonicalize.js';
import { chunkText } from './chunker.js';
import { getSharedLex } from './handlers.js';
import { items } from '../storage/items.js';
import { snippets, capText, computeHash, type SnippetRow } from '../storage/snippets.js';
import { vectors } from '../storage/vectors.js';
import { embedIndex } from '../models/router.js';
import type { SnippetExtractedMessage } from '../shared/rpc-protocol.js';

export interface HandleSnippetDeps {
  now?: () => number;
  logger?: { warn: (msg: string, ctx?: unknown) => void };
}

// TODO: router.getModelId() does not exist; placeholder until the API is added.
function getModelId(): string {
  return 'unknown';
}

function vecNorm(v: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i] * v[i];
  return Math.sqrt(sum);
}

/**
 * Handles a snippet-extracted message: canonicalizes URL, looks up item,
 * chunks + embeds text, upserts snippet row + vectors, updates the shared
 * lex index with the chunk-1 text prefix, and returns the resulting row.
 * Returns null and logs on unrecoverable errors.
 */
export async function handleSnippet(
  msg: SnippetExtractedMessage['payload'],
  deps?: HandleSnippetDeps,
): Promise<SnippetRow | null> {
  const now = deps?.now ?? (() => Date.now());
  const logger = deps?.logger ?? { warn: (m: string, ctx?: unknown) => console.warn(m, ctx) };

  let canonicalUrl: string;
  try {
    ({ canonicalUrl } = canonicalize(msg.url));
  } catch {
    logger.warn('[snippet-handler] cannot canonicalize url', msg.url);
    return null;
  }

  const item = await items.getByCanonicalUrl(canonicalUrl);
  if (!item) {
    logger.warn('[snippet-handler] no item found for canonicalUrl — page may not be indexed yet', canonicalUrl);
    return null;
  }

  const ts = now();

  // Unfetchable path: record a stub but do not touch vectors or lex.
  if (msg.extracted === null) {
    const hash = await computeHash(canonicalUrl, 'EMPTY');
    const stub: SnippetRow = {
      hash,
      itemId: item.id,
      canonicalUrl,
      text: '',
      chunks: [],
      status: 'unfetchable',
      modelId: getModelId(),
      createdAt: ts,
      updatedAt: ts,
      bytes: 0,
    };
    await snippets.deleteByItemId(item.id);
    await snippets.upsert(stub);
    return stub;
  }

  // Cap text to 8 KB on a word boundary before chunking.
  const text = capText(msg.extracted.text);
  const bytes = new TextEncoder().encode(text).length;
  const hash = await computeHash(canonicalUrl, text);

  // Preserve createdAt across re-indexing of the same content.
  const existing = await snippets.getByHash(hash);
  const createdAt = existing?.createdAt ?? ts;

  // Chunk text; if empty (text was empty) use a single space as a fallback
  // so we always produce at least one vector.
  const rawChunks = chunkText(text);
  const chunkTexts = rawChunks.length > 0 ? rawChunks.map((c) => c.text) : [text || ' '];

  const vecs = await embedIndex(chunkTexts);

  // Store per-chunk vectors and build the chunk record list.
  const chunkRecords: SnippetRow['chunks'] = [];
  for (let i = 0; i < chunkTexts.length; i++) {
    // vectorHash = sha256(hash + '|' + i).slice(0, 32)
    const vectorHash = await computeHash(hash, String(i));
    const vec = vecs[i];
    await vectors.getOrPut(vectorHash, vec, vecNorm(vec), getModelId());
    chunkRecords.push({ index: i, text: chunkTexts[i], vectorHash });
  }

  const row: SnippetRow = {
    hash,
    itemId: item.id,
    canonicalUrl,
    text,
    chunks: chunkRecords,
    status: 'ok',
    modelId: getModelId(),
    createdAt,
    updatedAt: ts,
    bytes,
  };

  await snippets.deleteByItemId(item.id);
  await snippets.upsert(row);

  // Merge chunk-0 prefix into the shared lex for snippet-text search.
  const lex = getSharedLex();
  if (lex && chunkRecords.length > 0) {
    lex.addSnippetText(item.id, chunkRecords[0].text.slice(0, 500));
  }

  return row;
}
