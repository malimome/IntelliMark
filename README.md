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

## Using the extension

Three ways to open IntelliMark:

1. **Toolbar icon** — click the IntelliMark icon in the browser toolbar. If it isn't visible, click the puzzle-piece **Extensions** menu (Chromium) or the extensions button (Firefox) and pin it.
2. **Keyboard shortcut** — press **`Alt+Shift+K`** (default on Windows, Linux, and macOS). Rebind it any time:
   - Chromium: `chrome://extensions/shortcuts`
   - Firefox: `about:addons` → gear icon → **Manage Extension Shortcuts**
3. **Omnibox / address bar** — type **`bts`** in the URL bar, press <kbd>Tab</kbd> or <kbd>Space</kbd>, then type your query.

Once open, type to search across bookmarks, open tabs, and recent history. <kbd>↑</kbd>/<kbd>↓</kbd> to navigate, <kbd>Enter</kbd> to open, <kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>Enter</kbd> to open in a new tab. Filter operators: `tag:foo`, `site:example.com`, `in:work`, `-negation`, `"quoted phrase"`.

Optional features (all default off, opt-in per feature) live under **Options → Intelligence**: remote-model re-rank, auto-tag bookmarks, duplicate-tab detection. Configure a remote provider (OpenAI-compatible / Azure / Ollama) under **Options → Model**.

## Architecture

See the design spec. Key rules:

- TypeScript throughout.
- Only files under `src/platform/` may import `webextension-polyfill` / browser globals. Enforced by ESLint.
- The embedding model runs in a dedicated Web Worker (arrives in Phase 1).
- All IndexedDB writes flow through a single-writer indexer worker (arrives in Phase 1).
