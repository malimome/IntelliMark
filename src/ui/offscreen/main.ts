import { extractArticle } from '../../indexer/extract.js';
import { browser } from '../../platform/index.js';

type MessageListener = Parameters<typeof browser.runtime.onMessage.addListener>[0];

const listener: MessageListener = (msg: unknown): Promise<{ extracted: ReturnType<typeof extractArticle> }> | false => {
  if (typeof msg !== 'object' || msg === null) return false;
  const m = msg as { type?: string; html?: string };
  if (m.type !== 'offscreen-extract' || typeof m.html !== 'string') return false;

  const doc = new DOMParser().parseFromString(m.html, 'text/html');
  const extracted = extractArticle(doc);
  return Promise.resolve({ extracted });
};

browser.runtime.onMessage.addListener(listener);
