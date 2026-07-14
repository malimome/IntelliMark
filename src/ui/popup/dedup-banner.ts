import type { Cluster } from '../../query/tab-dedup.js';

export type { Cluster };

export interface DedupBannerHooks {
  onDetect: () => Promise<Cluster[]>;
  onClose: (tabIds: number[]) => Promise<{ closed: number }>;
  container: HTMLElement;
}

export interface DedupBannerHandle {
  refresh: () => Promise<void>;
  dispose: () => void;
}

/**
 * Installs a compact "duplicate tabs" banner inside `hooks.container`.
 *
 * Representative design: the representative tab (first member in sorted order)
 * is rendered with its checkbox disabled AND unchecked so it is never included
 * in the close list, even if the user checks "select all".
 */
export function installDedupBanner(hooks: DedupBannerHooks): DedupBannerHandle {
  const { container, onDetect, onClose } = hooks;

  // ── DOM skeleton ────────────────────────────────────────────────────────────
  const root = document.createElement('div');
  root.className = 'dedup-banner';
  root.hidden = true;
  container.appendChild(root);

  // ── Internal state ──────────────────────────────────────────────────────────
  let latestClusters: Cluster[] = [];

  // ── Helpers ─────────────────────────────────────────────────────────────────

  function closableCount(clusters: Cluster[]): number {
    return clusters.reduce((sum, c) => sum + (c.members.length - 1), 0);
  }

  function renderSummary(clusters: Cluster[]): void {
    const n = clusters.length;
    const m = closableCount(clusters);
    const groupWord = n === 1 ? 'group' : 'groups';
    const tabWord = m === 1 ? 'tab' : 'tabs';
    root.innerHTML = '';

    const text = document.createElement('span');
    text.className = 'dedup-banner__text';
    text.textContent = `${n} duplicate tab ${groupWord} found (${m} ${tabWord})`;

    const reviewBtn = document.createElement('button');
    reviewBtn.className = 'dedup-banner__review-btn';
    reviewBtn.textContent = 'Review';
    reviewBtn.addEventListener('click', renderPanel);

    root.appendChild(text);
    root.appendChild(reviewBtn);
    root.hidden = false;
  }

  function renderPanel(): void {
    root.innerHTML = '';

    const panel = document.createElement('div');
    panel.className = 'dedup-banner__panel';

    for (const cluster of latestClusters) {
      const repId = cluster.representativeId;
      const repMember = cluster.members.find(m => m.itemId === repId) ?? cluster.members[0];

      const clusterEl = document.createElement('div');
      clusterEl.className = 'dedup-banner__cluster';

      const heading = document.createElement('strong');
      heading.className = 'dedup-banner__rep-title';
      heading.textContent = repMember.title;
      clusterEl.appendChild(heading);

      const list = document.createElement('ul');
      list.className = 'dedup-banner__member-list';

      for (const member of cluster.members) {
        const isRep = member.itemId === repId;
        const li = document.createElement('li');
        li.className = 'dedup-banner__member';

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'dedup-banner__cb';
        cb.dataset['tabId'] = String(member.tabId);

        if (isRep) {
          // Representative: disabled and unchecked — never closed.
          cb.disabled = true;
          cb.checked = false;
        } else {
          cb.checked = true;
        }

        const label = document.createElement('label');
        label.className = 'dedup-banner__member-label';
        label.appendChild(cb);

        const titleSpan = document.createElement('span');
        titleSpan.className = 'dedup-banner__member-title';
        titleSpan.textContent = member.title;
        label.appendChild(titleSpan);

        const urlSpan = document.createElement('span');
        urlSpan.className = 'dedup-banner__member-url';
        urlSpan.textContent = member.url;
        label.appendChild(urlSpan);

        li.appendChild(label);
        list.appendChild(li);
      }

      clusterEl.appendChild(list);
      panel.appendChild(clusterEl);
    }

    // ── Bottom buttons ───────────────────────────────────────────────────────
    const actions = document.createElement('div');
    actions.className = 'dedup-banner__actions';

    const closeBtn = document.createElement('button');
    closeBtn.className = 'dedup-banner__close-btn';

    const cancelBtn = document.createElement('button');
    cancelBtn.className = 'dedup-banner__cancel-btn';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', () => {
      renderSummary(latestClusters);
    });

    function updateCloseLabel(): void {
      const checked = Array.from(
        root.querySelectorAll<HTMLInputElement>('.dedup-banner__cb:checked:not(:disabled)'),
      );
      const count = checked.length;
      const word = count === 1 ? 'tab' : 'tabs';
      closeBtn.textContent = `Close selected (${count} ${word})`;
      closeBtn.disabled = count === 0;
    }

    closeBtn.addEventListener('click', async () => {
      const tabIds = Array.from(
        root.querySelectorAll<HTMLInputElement>('.dedup-banner__cb:checked:not(:disabled)'),
      ).map(cb => Number(cb.dataset['tabId']));

      if (tabIds.length === 0) return;

      const word = tabIds.length === 1 ? 'tab' : 'tabs';
      const confirmed = window.confirm(
        `Close ${tabIds.length} ${word}? This cannot be undone.`,
      );
      if (!confirmed) return;

      await onClose(tabIds);
      await refresh();
    });

    // Listen for checkbox changes to keep the label current.
    panel.addEventListener('change', updateCloseLabel);

    actions.appendChild(closeBtn);
    actions.appendChild(cancelBtn);

    root.appendChild(panel);
    root.appendChild(actions);
    root.hidden = false;

    // Set initial label after DOM is ready.
    updateCloseLabel();
  }

  // ── refresh ─────────────────────────────────────────────────────────────────
  async function refresh(): Promise<void> {
    const clusters = await onDetect();
    latestClusters = clusters;

    if (clusters.length === 0) {
      root.hidden = true;
      root.innerHTML = '';
      return;
    }

    renderSummary(clusters);
  }

  // ── dispose ──────────────────────────────────────────────────────────────────
  function dispose(): void {
    root.remove();
  }

  return { refresh, dispose };
}
