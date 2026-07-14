# IntelliMark

Intelligent semantic search across your bookmarks, open tabs, and recent history — as a browser extension for Chromium (Chrome, Edge, Brave, Opera, Arc, Vivaldi) and Firefox.

Status: v2 in development. See `docs/superpowers/specs/2026-07-12-intellimark-v2-design.md` for the design and `docs/superpowers/plans/2026-07-13-intellimark-v2.md` for the phased implementation plan.

## Developing

Prerequisites: Node 20 (see `.nvmrc`), pnpm 9.

```bash
pnpm install
pnpm lint && pnpm typecheck && pnpm test
pnpm build            # produces dist/chromium/ and dist/firefox/
pnpm package          # additionally produces dist/{chromium,firefox}.zip
pnpm check:size       # enforces bundle-size budgets
```

### Load in a browser

- **Chromium:** `chrome://extensions` → Developer mode → Load unpacked → select `dist/chromium/`.
- **Firefox:** `about:debugging#/runtime/this-firefox` → Load Temporary Add-on → select any file in `dist/firefox/`.

Clicking the toolbar icon should open a popup showing `pong`. That's the current skeleton.

## Architecture

See the design spec. Key rules:

- TypeScript throughout.
- Only files under `src/platform/` may import `webextension-polyfill` / browser globals. Enforced by ESLint.
- The embedding model runs in a dedicated Web Worker (arrives in Phase 1).
- All IndexedDB writes flow through a single-writer indexer worker (arrives in Phase 1).
