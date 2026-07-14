import { items } from '../storage/items.js';

export const DEBUG_GET_ALL_ITEMS = 'debug:getAllItems';

export type DebugDump = {
  items: Array<{ id: string; source: string; title: string; canonicalUrl: string }>;
  counts: { bookmark: number; history: number; tab: number };
};

type RegisterFn = (method: string, handler: (...args: unknown[]) => Promise<unknown>) => void;

export function registerDebugHandlers(register: RegisterFn): void {
  register(DEBUG_GET_ALL_ITEMS, async (): Promise<DebugDump> => {
    const [bookmark, history, tab, all] = await Promise.all([
      items.count('bookmark'), items.count('history'), items.count('tab'),
      items.query({ limit: 20 }),
    ]);
    return {
      items: all.map((r) => ({ id: r.id, source: r.source, title: r.title, canonicalUrl: r.canonicalUrl })),
      counts: { bookmark, history, tab },
    };
  });
}
