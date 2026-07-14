import { rpc as rpcRaw } from '../shared/rpc.js';
import type { RpcMethodMap } from '../../shared/rpc-protocol.js';
import { mountModel } from './sections/model.js';
import { mountSources } from './sections/sources.js';
import { mountSnippets } from './sections/snippets.js';
import { mountStorage } from './sections/storage.js';
import { mountSearch } from './sections/search.js';
import { mountPrivacy } from './sections/privacy.js';
import { mountExperimental } from './sections/experimental.js';
import { mountIntelligence } from './sections/intelligence.js';

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

const rpc = rpcRaw as unknown as RpcClient;

mountModel(document.querySelector('.model-mount')!, rpc);
mountSources(document.querySelector('.sources-mount')!, rpc);
mountSnippets(document.querySelector('.snippets-mount')!, rpc);
mountStorage(document.querySelector('.storage-mount')!, rpc);
mountSearch(document.querySelector('.search-mount')!, rpc);
mountPrivacy(document.querySelector('.privacy-mount')!, rpc);
mountExperimental(document.querySelector('.experimental-mount')!, rpc);
mountIntelligence(document.querySelector('.intelligence-mount')!, rpc);

// Highlight active nav link on scroll
const sections = document.querySelectorAll<HTMLElement>('section[id]');
const links = document.querySelectorAll<HTMLAnchorElement>('#sidebar a');

function updateActiveLink(): void {
  let current = '';
  for (const section of sections) {
    if (section.getBoundingClientRect().top <= 80) current = section.id;
  }
  for (const link of links) {
    link.classList.toggle('active', link.getAttribute('href') === '#' + current);
  }
}

document.addEventListener('scroll', updateActiveLink, { passive: true });
updateActiveLink();
