import type { RpcMethodMap } from '../../../shared/rpc-protocol.js';
import type { FeatureName } from '../../../shared/config.js';
import { browser } from '../../../platform/index.js';

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

const BANNER_KEY = 'intel-banner-dismissed';

const REMOTE_DEPENDENT = new Set<FeatureName>(['REMOTE_MODEL', 'RERANK', 'AUTOTAG']);

interface FlagDef {
  flag: FeatureName;
  title: string;
  description: string;
}

const FLAG_DEFS: FlagDef[] = [
  {
    flag: 'REMOTE_MODEL',
    title: 'Remote model',
    description:
      'Route re-ranking and auto-tagging through your configured remote provider. Embeddings remain local for this release.',
  },
  {
    flag: 'RERANK',
    title: 'Re-rank results',
    description:
      'Ask the remote model to re-order the top 20 results. Adds ~1 s latency; shown behind a Refine pill if the popup has moved on.',
  },
  {
    flag: 'AUTOTAG',
    title: 'Auto-tag bookmarks',
    description:
      'When a bookmark is indexed, ask the remote model to suggest up to 5 short tags.',
  },
  {
    flag: 'TAB_DEDUP',
    title: 'Detect duplicate tabs',
    description:
      'Show a banner in the popup when open tabs look near-duplicate. Manual close only.',
  },
];

export function mountIntelligence(root: HTMLElement, rpc: RpcClient): { unmount: () => void } {
  const container = document.createElement('div');
  container.className = 'intelligence-container';

  // ── Dismissible info banner ─────────────────────────────────────────────────
  const banner = document.createElement('div');
  banner.className = 'intelligence-banner';
  banner.dataset.role = 'banner';

  const bannerText = document.createElement('span');
  bannerText.textContent = 'All Intelligence features are experimental and default off.';

  const dismissBtn = document.createElement('button');
  dismissBtn.type = 'button';
  dismissBtn.className = 'intelligence-banner-dismiss';
  dismissBtn.dataset.role = 'banner-dismiss';
  dismissBtn.setAttribute('aria-label', 'Dismiss');
  dismissBtn.textContent = '✕';

  banner.appendChild(bannerText);
  banner.appendChild(dismissBtn);
  container.appendChild(banner);

  // ── Flag rows ─────────────────────────────────────────────────────────────
  const warningEls = new Map<FeatureName, HTMLParagraphElement>();

  for (const { flag, title, description } of FLAG_DEFS) {
    const row = document.createElement('div');
    row.className = 'field intelligence-row';
    row.dataset.flag = flag;

    const label = document.createElement('label');

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.disabled = true;
    cb.dataset.role = `flag-${flag}`;

    const titleSpan = document.createElement('span');
    titleSpan.className = 'intelligence-flag-title';
    titleSpan.textContent = ` ${title}`;

    label.appendChild(cb);
    label.appendChild(titleSpan);
    row.appendChild(label);

    const descEl = document.createElement('p');
    descEl.className = 'intelligence-flag-desc';
    descEl.textContent = description;
    row.appendChild(descEl);

    const warningEl = document.createElement('p');
    warningEl.className = 'intelligence-flag-warning';
    warningEl.dataset.role = `warning-${flag}`;
    warningEl.textContent = 'No API key configured — set one in the Model section.';
    warningEl.style.display = 'none';
    row.appendChild(warningEl);
    warningEls.set(flag, warningEl);

    container.appendChild(row);
  }

  root.appendChild(container);

  // ── Helpers ─────────────────────────────────────────────────────────────────
  function getCb(flag: FeatureName): HTMLInputElement {
    return container.querySelector<HTMLInputElement>(`[data-role="flag-${flag}"]`)!;
  }

  // Inline error span (shared across all flags; clears automatically after 5 s).
  const flagErrorEl = document.createElement('span');
  flagErrorEl.className = 'intelligence-error';
  flagErrorEl.dataset.role = 'flag-error';
  container.appendChild(flagErrorEl);

  let flagErrorTimer: ReturnType<typeof setTimeout> | null = null;
  function showFlagError(msg: string): void {
    flagErrorEl.textContent = msg;
    if (flagErrorTimer !== null) clearTimeout(flagErrorTimer);
    flagErrorTimer = setTimeout(() => {
      flagErrorEl.textContent = '';
      flagErrorTimer = null;
    }, 5000);
  }

  // ── Initial load ─────────────────────────────────────────────────────────
  void browser.storage.local.get(BANNER_KEY).then((result) => {
    if (result[BANNER_KEY] === true) {
      banner.style.display = 'none';
    }
  });

  void Promise.all(
    FLAG_DEFS.map(({ flag }) =>
      rpc('feature-flag-get', flag).then((v) => ({ flag, v })),
    ),
  ).then((results) => {
    for (const { flag, v } of results) {
      const cb = getCb(flag);
      cb.checked = Boolean(v);
      cb.disabled = false;
    }
  });

  // ── Event listeners ─────────────────────────────────────────────────────────
  const ac = new AbortController();

  dismissBtn.addEventListener(
    'click',
    () => {
      banner.style.display = 'none';
      void browser.storage.local.set({ [BANNER_KEY]: true });
    },
    { signal: ac.signal },
  );

  for (const { flag } of FLAG_DEFS) {
    const cb = getCb(flag);
    cb.addEventListener(
      'change',
      async () => {
        const on = cb.checked;
        try {
          await rpc('feature-flag-set', flag, on);

          const warningEl = warningEls.get(flag)!;
          if (on && REMOTE_DEPENDENT.has(flag)) {
            const cfg = await rpc('remote-config-get');
            const hasKey = cfg != null && (cfg as { hasKey: boolean }).hasKey;
            warningEl.style.display = hasKey ? 'none' : '';
          } else {
            warningEl.style.display = 'none';
          }
        } catch (err) {
          cb.checked = !on;
          showFlagError(`Failed to update setting: ${String((err as Error)?.message ?? err)}`);
        }
      },
      { signal: ac.signal },
    );
  }

  return {
    unmount() {
      ac.abort();
      if (flagErrorTimer !== null) {
        clearTimeout(flagErrorTimer);
        flagErrorTimer = null;
      }
      container.remove();
    },
  };
}
