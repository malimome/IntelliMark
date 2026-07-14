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
}

type LexDoc = { id: string; title: string; url: string; tags: string };

const MS_OPTIONS: ConstructorParameters<typeof MiniSearch<LexDoc>>[0] = {
  fields: ['title', 'url', 'tags'],
  storeFields: ['id'],
  idField: 'id',
};

export function createLex(): LexIndex {
  let ms = new MiniSearch<LexDoc>(MS_OPTIONS);

  return {
    add({ id, title, url, tags }) {
      const doc: LexDoc = { id, title, url, tags: tags?.join(' ') ?? '' };
      try {
        ms.replace(doc);
      } catch {
        // replace throws if id doesn't exist yet — add fresh
        ms.add(doc);
      }
    },

    remove(id) {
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
      return new TextEncoder().encode(JSON.stringify(ms));
    },

    deserialize(bytes) {
      const json = new TextDecoder().decode(bytes);
      ms = MiniSearch.loadJSON<LexDoc>(json, MS_OPTIONS);
    },

    size() {
      return ms.documentCount;
    },

    clear() {
      ms.removeAll();
    },
  };
}
