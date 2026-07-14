/**
 * Deterministic 30-item seed for the eval harness.
 *
 * Inserts 10 bookmarks, 10 history entries, and 10 tabs into fake-idb,
 * stores pseudo-embed vectors for each item's title, and populates a
 * fresh LexIndex. Returns the populated LexIndex for use with initEngine().
 */

import { items } from '../../src/storage/items.js';
import { vectors } from '../../src/storage/vectors.js';
import { createLex } from '../../src/query/lex.js';
import type { LexIndex } from '../../src/query/lex.js';
import type { Source } from '../../src/shared/item-types.js';
import { pseudoEmbed } from './pseudo-embed.js';

type SeedDef = {
  id: string;
  source: Source;
  title: string;
  url: string;
  folderPath?: string[];
};

// 10 bookmarks — technical dev topics
const BOOKMARKS: SeedDef[] = [
  {
    id: 'bm-1',
    source: 'bookmark',
    title: 'javascript performance tips',
    url: 'https://v8.dev/blog/js-performance',
    folderPath: ['dev', 'frontend'],
  },
  {
    id: 'bm-2',
    source: 'bookmark',
    title: 'python asyncio guide',
    url: 'https://docs.python.org/3/library/asyncio.html',
    folderPath: ['dev', 'backend'],
  },
  {
    id: 'bm-3',
    source: 'bookmark',
    title: 'rust ownership explained',
    url: 'https://doc.rust-lang.org/book/ch04-01-what-is-ownership.html',
    folderPath: ['research'],
  },
  {
    id: 'bm-4',
    source: 'bookmark',
    title: 'postgres index tuning',
    url: 'https://www.postgresql.org/docs/current/performance-tips.html',
    folderPath: ['dev', 'backend'],
  },
  {
    id: 'bm-5',
    source: 'bookmark',
    title: 'docker compose networking',
    url: 'https://docs.docker.com/compose/networking/',
    folderPath: ['dev', 'backend'],
  },
  {
    id: 'bm-6',
    source: 'bookmark',
    title: 'kubernetes pod affinity',
    url: 'https://kubernetes.io/docs/concepts/scheduling-eviction/assign-pod-node/',
    folderPath: ['dev', 'backend'],
  },
  {
    id: 'bm-7',
    source: 'bookmark',
    title: 'terraform state management',
    url: 'https://developer.hashicorp.com/terraform/language/state',
    folderPath: ['dev', 'backend'],
  },
  {
    id: 'bm-8',
    source: 'bookmark',
    title: 'react hooks patterns',
    url: 'https://react.dev/reference/react',
    folderPath: ['dev', 'frontend'],
  },
  {
    id: 'bm-9',
    source: 'bookmark',
    title: 'git rebase workflow',
    url: 'https://git-scm.com/docs/git-rebase',
    folderPath: ['dev', 'backend'],
  },
  {
    id: 'bm-10',
    source: 'bookmark',
    title: 'nginx reverse proxy',
    url: 'https://nginx.org/en/docs/http/ngx_http_proxy_module.html',
    folderPath: ['dev', 'backend'],
  },
];

// 10 history entries — mixed browsing
const HISTORY: SeedDef[] = [
  {
    id: 'hist-1',
    source: 'history',
    title: 'weather san francisco',
    url: 'https://weather.com/weather/today/l/San+Francisco+CA',
  },
  {
    id: 'hist-2',
    source: 'history',
    title: 'stack overflow question about typescript generics',
    url: 'https://stackoverflow.com/questions/tagged/typescript-generics',
  },
  {
    id: 'hist-3',
    source: 'history',
    title: 'mdn array methods reference',
    url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array',
  },
  {
    id: 'hist-4',
    source: 'history',
    title: 'github pull request checklist',
    url: 'https://github.com/features/code-review',
  },
  {
    id: 'hist-5',
    source: 'history',
    title: 'hackernews front page',
    url: 'https://news.ycombinator.com/',
  },
  {
    id: 'hist-6',
    source: 'history',
    title: 'nyt cooking pasta recipes',
    url: 'https://cooking.nytimes.com/topics/pasta',
  },
  {
    id: 'hist-7',
    source: 'history',
    title: 'google flights sfo lax',
    url: 'https://www.google.com/travel/flights',
  },
  {
    id: 'hist-8',
    source: 'history',
    title: 'wikipedia rust language',
    url: 'https://en.wikipedia.org/wiki/Rust_(programming_language)',
  },
  {
    id: 'hist-9',
    source: 'history',
    title: 'sqlite blog fts5',
    url: 'https://www.sqlite.org/fts5.html',
  },
  {
    id: 'hist-10',
    source: 'history',
    title: 'hn discussion webassembly simd',
    url: 'https://news.ycombinator.com/item?id=38000001',
  },
];

// 10 tabs — active browser tabs
const TABS: SeedDef[] = [
  {
    id: 'tab-1',
    source: 'tab',
    title: 'youtube video about vim keybindings',
    url: 'https://www.youtube.com/watch?v=vim-keybindings',
  },
  {
    id: 'tab-2',
    source: 'tab',
    title: 'slack workspace channel general',
    url: 'https://app.slack.com/client/T0000/C0000',
  },
  {
    id: 'tab-3',
    source: 'tab',
    title: 'notion doc project roadmap 2026',
    url: 'https://www.notion.so/project-roadmap-2026',
  },
  {
    id: 'tab-4',
    source: 'tab',
    title: 'figma design system components',
    url: 'https://www.figma.com/file/design-system-components',
  },
  {
    id: 'tab-5',
    source: 'tab',
    title: 'linear issue backend api',
    url: 'https://linear.app/team/issue/BACK-001',
  },
  {
    id: 'tab-6',
    source: 'tab',
    title: 'google calendar week view',
    url: 'https://calendar.google.com/calendar/r/week',
  },
  {
    id: 'tab-7',
    source: 'tab',
    title: 'chatgpt conversation about databases',
    url: 'https://chatgpt.com/c/databases-conversation',
  },
  {
    id: 'tab-8',
    source: 'tab',
    title: 'aws console ec2 dashboard',
    url: 'https://console.aws.amazon.com/ec2/v2/home',
  },
  {
    id: 'tab-9',
    source: 'tab',
    title: 'datadog metrics dashboard cpu',
    url: 'https://app.datadoghq.com/dashboard/metrics',
  },
  {
    id: 'tab-10',
    source: 'tab',
    title: 'linkedin feed home',
    url: 'https://www.linkedin.com/feed/',
  },
];

const ALL_SEED: SeedDef[] = [...BOOKMARKS, ...HISTORY, ...TABS];

/**
 * Seeds fake-idb with the 30 deterministic items and their pseudo-vectors.
 * Returns a populated LexIndex ready for initEngine().
 *
 * `baseNow` defaults to Date.now(). Items are spread 3 days apart
 * (newest first) across 90 days.
 */
export async function seedProfile(baseNow = Date.now()): Promise<LexIndex> {
  const lex = createLex();

  for (let i = 0; i < ALL_SEED.length; i++) {
    const def = ALL_SEED[i];
    const vec = pseudoEmbed(def.title);
    const vectorHash = `eval-${def.id}`;
    const createdAt = baseNow - i * 3 * 86_400_000;

    await vectors.getOrPut(vectorHash, vec, 1.0, 'pseudo-embed-v1');

    const saved = await items.upsert({
      id: def.id,
      source: def.source,
      url: def.url,
      title: def.title,
      folderPath: def.folderPath,
      createdAt,
      lastVisitAt: def.source === 'history' ? createdAt : undefined,
      visitCount: 1,
      vectorHash,
    });

    lex.add({ id: saved.id, title: saved.title, url: saved.url });
  }

  return lex;
}
