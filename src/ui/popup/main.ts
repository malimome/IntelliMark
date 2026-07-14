import { rpc } from '../shared/rpc.js';
import type { DebugDump } from '../../background/debug-rpc.js';

async function boot() {
  const status = document.getElementById('status');
  const counts = document.getElementById('counts');
  const titles = document.getElementById('titles');
  if (!status || !counts || !titles) return;
  try {
    const reply = await rpc<string>('ping');
    status.textContent = reply;
    const dump = await rpc<DebugDump>('debug:getAllItems');
    counts.textContent = `bookmarks: ${dump.counts.bookmark}  history: ${dump.counts.history}  tabs: ${dump.counts.tab}`;
    titles.innerHTML = '';
    for (const item of dump.items.slice(0, 5)) {
      const li = document.createElement('li');
      li.textContent = `[${item.source}] ${item.title}`;
      titles.appendChild(li);
    }
  } catch (err) {
    status.textContent = `error: ${(err as Error).message}`;
  }
}

void boot();
