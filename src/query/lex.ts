import MiniSearch from 'minisearch';

export type LexHit = { id: string; score: number };

export interface LexIndex {
  add(item: { id: string; title: string; url: string; tags?: string[] }): void;
  remove(id: string): void;
  search(text: string, limit: number): LexHit[];
  serialize(): Uint8Array;
  deserialize(bytes: Uint8Array): void;
  size(): number;
  clear(): void;
  /** Merges snippet text into an existing doc's snippet field.
   *  If the doc doesn't exist yet, creates a stub so the snippet is
   *  immediately searchable; the stub is promoted to a full doc when add() is called. */
  addSnippetText(id: string, text: string): void;
}

type LexDoc = { id: string; title: string; url: string; tags: string; snippet: string };

const MS_OPTIONS: ConstructorParameters<typeof MiniSearch<LexDoc>>[0] = {
  fields: ['title', 'url', 'tags', 'snippet'],
  storeFields: ['id'],
  idField: 'id',
};

export function createLex(): LexIndex {
  let ms = new MiniSearch<LexDoc>(MS_OPTIONS);
  // Shadow map tracks the full LexDoc for every indexed document so that
  // addSnippetText can merge into it without a MiniSearch direct-read API.
  let shadowMap = new Map<string, LexDoc>();

  return {
    add({ id, title, url, tags }) {
      // Preserve any snippet that was registered before this doc was added.
      const existingSnippet = shadowMap.get(id)?.snippet ?? '';
      const doc: LexDoc = { id, title, url, tags: tags?.join(' ') ?? '', snippet: existingSnippet };
      shadowMap.set(id, doc);
      try {
        ms.replace(doc);
      } catch {
        ms.add(doc);
      }
    },

    remove(id) {
      shadowMap.delete(id);
      try {
        ms.discard(id);
      } catch {
        // safe to ignore — id not in index
      }
    },

    search(text, limit) {
      const results = ms.search(text, { prefix: true, fuzzy: 0.2, combineWith: 'AND' });
      return results.slice(0, limit).map((r) => ({ id: r.id as string, score: r.score }));
    },

    serialize() {
      const msObj = JSON.parse(JSON.stringify(ms)) as unknown;
      const payload = { shadow: [...shadowMap.entries()], ms: msObj };
      return new TextEncoder().encode(JSON.stringify(payload));
    },

    deserialize(bytes) {
      const json = new TextDecoder().decode(bytes);
      let parsed: unknown;
      try { parsed = JSON.parse(json); } catch { parsed = null; }

      if (
        parsed !== null &&
        typeof parsed === 'object' &&
        'ms' in (parsed as object) &&
        'shadow' in (parsed as object)
      ) {
        // New format: { shadow: [...entries], ms: <minisearch-json-object> }
        const obj = parsed as { ms: unknown; shadow: [string, LexDoc][] };
        try {
          ms = MiniSearch.loadJSON<LexDoc>(JSON.stringify(obj.ms), MS_OPTIONS);
          shadowMap = new Map(obj.shadow);
        } catch {
          ms = new MiniSearch<LexDoc>(MS_OPTIONS);
          shadowMap = new Map();
        }
      } else {
        // Old format: raw MiniSearch JSON without shadow wrapper.
        // Degrade gracefully — shadow is empty; snippet features are unavailable
        // for the pre-existing data but won't crash.
        try {
          ms = MiniSearch.loadJSON<LexDoc>(json, MS_OPTIONS);
        } catch {
          ms = new MiniSearch<LexDoc>(MS_OPTIONS);
        }
        shadowMap = new Map();
      }
    },

    size() {
      return ms.documentCount;
    },

    clear() {
      shadowMap.clear();
      ms.removeAll();
    },

    addSnippetText(id, text) {
      const existing = shadowMap.get(id);
      if (existing) {
        existing.snippet = text;
        ms.replace(existing);
      } else {
        // Doc not yet added — create a stub so snippet is immediately searchable.
        const stub: LexDoc = { id, title: '', url: '', tags: '', snippet: text };
        shadowMap.set(id, stub);
        try {
          ms.replace(stub);
        } catch {
          ms.add(stub);
        }
      }
    },
  };
}
