import { browser } from '../platform/index.js';
import { items } from '../storage/items.js';
import { canonicalize } from '../indexer/canonicalize.js';
import { log } from '../shared/log.js';

export async function smartOpen(id: string): Promise<{ action: 'switched' | 'navigated'; tabId: number }> {
  const item = await items.getById(id);
  if (!item) throw new Error(`item not found: ${id}`);

  let allTabs: browser.Tabs.Tab[];
  try {
    allTabs = await browser.tabs.query({});
  } catch (err) {
    throw new Error(`smartOpen: tabs.query failed — ${String(err)}`, { cause: err });
  }

  const match = allTabs.find((t) => {
    try {
      return t.url ? canonicalize(t.url).canonicalUrl === item.canonicalUrl : false;
    } catch {
      return false;
    }
  });

  if (match?.id !== undefined && match.windowId !== undefined) {
    try {
      await browser.tabs.update(match.id, { active: true });
      await browser.windows.update(match.windowId, { focused: true });
    } catch (err) {
      throw new Error(`smartOpen: failed to switch to tab ${match.id} — ${String(err)}`, { cause: err });
    }
    return { action: 'switched', tabId: match.id };
  }

  let current: browser.Tabs.Tab | undefined;
  try {
    [current] = await browser.tabs.query({ active: true, currentWindow: true });
  } catch (err) {
    throw new Error(`smartOpen: tabs.query(active) failed — ${String(err)}`, { cause: err });
  }

  if (!current?.id) {
    log.warn('[actions] no active tab — cannot navigate');
    throw new Error('smartOpen: no active tab found');
  }

  try {
    await browser.tabs.update(current.id, { url: item.url });
  } catch (err) {
    throw new Error(`smartOpen: tabs.update failed — ${String(err)}`, { cause: err });
  }

  return { action: 'navigated', tabId: current.id };
}

export async function openInBackground(ids: string[]): Promise<{ opened: number }> {
  let opened = 0;
  for (const id of ids) {
    const item = await items.getById(id);
    if (!item) continue;
    try {
      await browser.tabs.create({ url: item.url, active: false });
      opened++;
    } catch (err) {
      log.warn(`[actions] openInBackground: failed to create tab for ${id}`, { err: String(err) });
    }
  }
  return { opened };
}

export async function topDomains(n: number): Promise<string[]> {
  const all = await items.query();
  const counts = new Map<string, number>();
  for (const item of all) {
    if (item.domain) counts.set(item.domain, (counts.get(item.domain) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([d]) => d);
}

export async function topFolders(n: number): Promise<string[]> {
  const all = await items.query();
  const counts = new Map<string, number>();
  for (const item of all) {
    const folder = item.folderPath?.[0] ?? '';
    if (folder) counts.set(folder, (counts.get(folder) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([f]) => f);
}

export async function forceNavigate(id: string): Promise<{ tabId: number }> {
  const item = await items.getById(id);
  if (!item) throw new Error(`item not found: ${id}`);

  let current: browser.Tabs.Tab | undefined;
  try {
    [current] = await browser.tabs.query({ active: true, currentWindow: true });
  } catch (err) {
    throw new Error(`forceNavigate: tabs.query failed — ${String(err)}`, { cause: err });
  }

  if (!current?.id) throw new Error('forceNavigate: no active tab found');

  try {
    await browser.tabs.update(current.id, { url: item.url });
  } catch (err) {
    throw new Error(`forceNavigate: tabs.update failed — ${String(err)}`, { cause: err });
  }

  return { tabId: current.id };
}
