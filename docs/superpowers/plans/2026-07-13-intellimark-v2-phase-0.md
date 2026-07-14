# IntelliMark v2 — Phase 0: Repository Foundation (Detailed)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a buildable, testable, dual-browser-loadable skeleton with the strict `platform/` import boundary in place. No product features yet — a working "hello / ping / pong" shell that CI builds cleanly for both Chromium and Firefox.

**Architecture:** TypeScript source tree. `pnpm` for deps, `esbuild` for bundling, `vitest` for unit tests, `ESLint` (with a `no-restricted-imports` rule) for the platform boundary, `webextension-polyfill` for cross-browser API parity. Two manifests (`manifests/chromium.json`, `manifests/firefox.json`) → two dist outputs (`dist/chromium/`, `dist/firefox/`), each zippable and loadable.

**Tech Stack:** TypeScript 5.x, pnpm 9.x, Node 20 (LTS, from `.nvmrc`), esbuild 0.24.x, vitest 2.x, ESLint 9.x (flat config), webextension-polyfill 0.12.x.

## Global Constraints

(Copied verbatim from the parent plan `2026-07-13-intellimark-v2.md`. Every task honors these.)

- TypeScript everywhere. ESLint rule enforcing no direct `chrome.*` / `browser.*` / `webextension-polyfill` imports outside `src/platform/`.
- `src/shared/config.ts` is the single source of truth for tunables. (Skeleton exists after Phase 0; populated later.)
- Baseline manifest permissions: `bookmarks`, `tabs`, `history`, `storage`, `alarms`, `omnibox`, `scripting`. **No host permissions at install.**
- CSP allows `wasm-unsafe-eval` (needed later for transformers.js).
- Bundle budgets (gzip, enforced by CI): popup < 50 KB, options < 60 KB, background < 100 KB. Model assets lazy-loaded from `assets/`, not counted.
- Default keyboard shortcut: **unset**. `commands` block present but no `suggested_key`.
- Pinned toolchain: `.nvmrc` + `packageManager` field in `package.json`.
- Every commit ends with:
  ```
  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```
- ESLint `no-restricted-imports` rule MUST fail lint if any file outside `src/platform/` imports `webextension-polyfill`, `chrome`, or `browser`.
- Firefox manifest MUST include `browser_specific_settings.gecko.id = "intellimark@malimome.dev"`.

---

## Task 1: Toolchain bootstrap

**Files:**
- Create: `package.json`, `.nvmrc`, `pnpm-lock.yaml` (via `pnpm install`), `.gitignore`, `tsconfig.json`, `tsconfig.build.json`

**Interfaces:**
- Consumes: nothing.
- Produces: `pnpm` scripts (initially `typecheck`); a Node 20 toolchain pinned via `.nvmrc` + `packageManager` field.

- [ ] **Step 1: Create `.nvmrc`**

  Content: `20`

- [ ] **Step 2: Create `package.json`**

  ```json
  {
    "name": "intellimark",
    "version": "2.0.0-dev.0",
    "private": true,
    "type": "module",
    "packageManager": "pnpm@9.12.3",
    "engines": { "node": ">=20 <21" },
    "scripts": {
      "typecheck": "tsc -p tsconfig.json --noEmit"
    },
    "devDependencies": {
      "typescript": "^5.6.0"
    }
  }
  ```

- [ ] **Step 3: Create `.gitignore`**

  ```
  node_modules/
  dist/
  *.log
  .DS_Store
  coverage/
  .vitest-cache/
  .superpowers/
  ```

- [ ] **Step 4: Create `tsconfig.json`**

  ```json
  {
    "compilerOptions": {
      "target": "ES2022",
      "module": "ESNext",
      "moduleResolution": "Bundler",
      "lib": ["ES2022", "DOM", "DOM.Iterable", "WebWorker"],
      "strict": true,
      "esModuleInterop": true,
      "skipLibCheck": true,
      "forceConsistentCasingInFileNames": true,
      "resolveJsonModule": true,
      "isolatedModules": true,
      "noEmit": true,
      "verbatimModuleSyntax": true,
      "types": ["node"]
    },
    "include": ["src/**/*", "test/**/*", "build/**/*"]
  }
  ```

- [ ] **Step 5: Install deps and typecheck**

  Run: `pnpm install && pnpm typecheck`
  Expected: install completes; typecheck runs and passes (nothing to check yet).

- [ ] **Step 6: Commit**

  ```
  chore: bootstrap TypeScript toolchain with pnpm

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 2: ESLint + platform-boundary rule

**Files:**
- Create: `eslint.config.js`
- Modify: `package.json` (add `lint` script + eslint deps)
- Create: `src/platform/.eslintrc.cjs` — override that *permits* the restricted imports inside the platform directory.

**Interfaces:**
- Consumes: TS toolchain from Task 1.
- Produces: `pnpm lint`. The rule that Task 5 will verify against a real violation.

- [ ] **Step 1: Add ESLint deps**

  Run: `pnpm add -D eslint @eslint/js typescript-eslint globals`

- [ ] **Step 2: Create `eslint.config.js`**

  ```js
  // @ts-check
  import js from '@eslint/js';
  import tseslint from 'typescript-eslint';
  import globals from 'globals';

  const restrictedForNonPlatform = {
    'no-restricted-imports': ['error', {
      paths: [
        { name: 'webextension-polyfill', message: 'Import browser APIs via src/platform only.' },
        { name: 'chrome', message: 'Import browser APIs via src/platform only.' },
        { name: 'browser', message: 'Import browser APIs via src/platform only.' }
      ]
    }]
  };

  export default tseslint.config(
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
      languageOptions: {
        ecmaVersion: 2022,
        sourceType: 'module',
        globals: { ...globals.browser, ...globals.webextensions, ...globals.node }
      }
    },
    {
      files: ['src/**/*.{ts,tsx,js}'],
      ignores: ['src/platform/**'],
      rules: restrictedForNonPlatform
    },
    {
      files: ['src/platform/**/*.{ts,tsx,js}'],
      rules: { /* platform is the boundary — restricted imports allowed here */ }
    },
    { ignores: ['dist/**', 'node_modules/**', 'coverage/**'] }
  );
  ```

- [ ] **Step 3: Add lint script to `package.json`**

  Update `scripts`:
  ```json
  "lint": "eslint .",
  "typecheck": "tsc -p tsconfig.json --noEmit"
  ```

- [ ] **Step 4: Run lint on the empty tree**

  Run: `pnpm lint`
  Expected: exit 0, no files to lint or only test-file-less passes.

- [ ] **Step 5: Commit**

  ```
  chore: add ESLint with platform-boundary import rule

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 3: Unit test harness

**Files:**
- Create: `vitest.config.ts`
- Create: `test/setup.ts` (empty stub)
- Create: `test/unit/sanity.test.ts` — one passing test to prove the harness works.
- Modify: `package.json` (add `test` script + vitest dep)

**Interfaces:**
- Consumes: TS toolchain.
- Produces: `pnpm test`.

- [ ] **Step 1: Add vitest**

  Run: `pnpm add -D vitest @vitest/coverage-v8`

- [ ] **Step 2: Create `vitest.config.ts`**

  ```ts
  import { defineConfig } from 'vitest/config';

  export default defineConfig({
    test: {
      environment: 'node',
      include: ['test/unit/**/*.test.ts', 'test/integration/**/*.test.ts'],
      setupFiles: ['test/setup.ts'],
      coverage: { provider: 'v8', reporter: ['text', 'html'] }
    }
  });
  ```

- [ ] **Step 3: Create `test/setup.ts`**

  ```ts
  // shared vitest setup — currently empty.
  export {};
  ```

- [ ] **Step 4: Write failing sanity test**

  `test/unit/sanity.test.ts`:
  ```ts
  import { describe, it, expect } from 'vitest';

  describe('sanity', () => {
    it('runs the test harness', () => {
      expect(1 + 1).toBe(2);
    });
  });
  ```

- [ ] **Step 5: Add script + run**

  Update `package.json`:
  ```json
  "test": "vitest run",
  "test:watch": "vitest"
  ```
  Run: `pnpm test`
  Expected: 1 test passes.

- [ ] **Step 6: Commit**

  ```
  chore: wire up vitest with a sanity test

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 4: Shared types + config skeleton

**Files:**
- Create: `src/shared/types.ts`
- Create: `src/shared/config.ts`
- Create: `src/shared/log.ts` (skeleton — real ring buffer arrives in Phase 5)
- Create: `test/unit/shared/config.test.ts`

**Interfaces:**
- Consumes: TS toolchain, vitest.
- Produces:
  - `type RpcRequest = { method: string; args: unknown[] }`
  - `type RpcResponse<T = unknown> = { ok: true; value: T } | { ok: false; error: string }`
  - `type BrowserId = 'chromium' | 'firefox'`
  - `const CONFIG` — a frozen object with `BUILD_ID?: string`, `MODEL_ID?: string`, and `BROWSER: BrowserId` (populated at build time via esbuild `define` in Task 10).
  - `log.info(msg, meta?)`, `log.warn(msg, meta?)`, `log.error(msg, meta?)` — currently thin wrappers over `console.*`.

- [ ] **Step 1: Write failing test for `CONFIG` immutability**

  `test/unit/shared/config.test.ts`:
  ```ts
  import { describe, it, expect } from 'vitest';
  import { CONFIG } from '../../../src/shared/config.js';

  describe('CONFIG', () => {
    it('is frozen', () => {
      expect(Object.isFrozen(CONFIG)).toBe(true);
    });

    it('exposes a BROWSER field', () => {
      expect(['chromium', 'firefox', 'unknown']).toContain(CONFIG.BROWSER);
    });
  });
  ```

- [ ] **Step 2: Run test, verify it fails**

  Run: `pnpm test`
  Expected: FAIL — module not found.

- [ ] **Step 3: Create `src/shared/types.ts`**

  ```ts
  export type BrowserId = 'chromium' | 'firefox';

  export type RpcRequest = { method: string; args: unknown[] };
  export type RpcResponse<T = unknown> =
    | { ok: true; value: T }
    | { ok: false; error: string };
  ```

- [ ] **Step 4: Create `src/shared/config.ts`**

  ```ts
  import type { BrowserId } from './types.js';

  // Populated at build time via esbuild `define`.
  // At test time these are undefined; fall back to sensible defaults.
  declare const __BROWSER__: BrowserId | undefined;
  declare const __BUILD_ID__: string | undefined;
  declare const __MODEL_ID__: string | undefined;

  export const CONFIG = Object.freeze({
    BROWSER: (typeof __BROWSER__ !== 'undefined' ? __BROWSER__ : 'unknown') as BrowserId | 'unknown',
    BUILD_ID: typeof __BUILD_ID__ !== 'undefined' ? __BUILD_ID__ : 'dev',
    MODEL_ID: typeof __MODEL_ID__ !== 'undefined' ? __MODEL_ID__ : 'unset'
  });
  ```

- [ ] **Step 5: Create `src/shared/log.ts`**

  ```ts
  type Meta = Record<string, unknown>;

  export const log = {
    info: (msg: string, meta?: Meta) => console.info('[intellimark]', msg, meta ?? ''),
    warn: (msg: string, meta?: Meta) => console.warn('[intellimark]', msg, meta ?? ''),
    error: (msg: string, meta?: Meta) => console.error('[intellimark]', msg, meta ?? '')
  };
  ```

- [ ] **Step 6: Run tests and lint**

  Run: `pnpm test && pnpm lint && pnpm typecheck`
  Expected: all pass.

- [ ] **Step 7: Commit**

  ```
  feat(shared): add types, config skeleton, and log stub

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 5: Platform module + boundary lint verification

**Files:**
- Create: `src/platform/index.ts` — re-exports `webextension-polyfill`.
- Create: `test/unit/platform/boundary.test.ts` — programmatic ESLint invocation confirming the rule fires from outside `src/platform/` and does NOT fire from inside it.

**Interfaces:**
- Consumes: `webextension-polyfill`, ESLint config from Task 2.
- Produces: `import { browser } from 'src/platform'`.

- [ ] **Step 1: Add the polyfill**

  Run: `pnpm add webextension-polyfill && pnpm add -D @types/webextension-polyfill`

- [ ] **Step 2: Write failing boundary test**

  `test/unit/platform/boundary.test.ts`:
  ```ts
  import { describe, it, expect } from 'vitest';
  import { ESLint } from 'eslint';

  const eslint = new ESLint({ overrideConfigFile: 'eslint.config.js' });

  async function lintText(code: string, filePath: string) {
    const results = await eslint.lintText(code, { filePath });
    const messages = results[0]?.messages ?? [];
    return messages.map(m => ({ ruleId: m.ruleId, message: m.message }));
  }

  describe('platform boundary', () => {
    it('rejects webextension-polyfill imports outside src/platform/', async () => {
      const messages = await lintText(
        `import browser from 'webextension-polyfill';\nconsole.log(browser);\n`,
        'src/background/leak.ts'
      );
      expect(messages.some(m => m.ruleId === 'no-restricted-imports')).toBe(true);
    });

    it('permits webextension-polyfill inside src/platform/', async () => {
      const messages = await lintText(
        `import browser from 'webextension-polyfill';\nconsole.log(browser);\n`,
        'src/platform/index.ts'
      );
      expect(messages.some(m => m.ruleId === 'no-restricted-imports')).toBe(false);
    });
  });
  ```

- [ ] **Step 3: Run test, verify it fails**

  Run: `pnpm test`
  Expected: FAIL — `src/platform/index.ts` doesn't exist yet AND/OR platform module missing.

  (The test lints synthetic text, so failure will be "module not found" for `src/platform/index.ts` via test runner or the rule not tripping. If the rule already trips correctly against a synthetic non-platform file, the second assertion still fails without the actual platform file.)

- [ ] **Step 4: Create the platform re-export**

  `src/platform/index.ts`:
  ```ts
  import browser from 'webextension-polyfill';
  export { browser };
  export type Browser = typeof browser;
  ```

- [ ] **Step 5: Rerun**

  Run: `pnpm test && pnpm lint && pnpm typecheck`
  Expected: all pass.

- [ ] **Step 6: Commit**

  ```
  feat(platform): add webextension-polyfill re-export and boundary test

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 6: RPC wrapper (client + server)

**Files:**
- Create: `src/shared/rpc-protocol.ts` — protocol types.
- Create: `src/background/rpc.ts` — server side: registers handlers, listens on `browser.runtime.onMessage`.
- Create: `src/ui/shared/rpc.ts` — client side: sends messages via `browser.runtime.sendMessage`.
- Create: `test/unit/rpc/rpc.test.ts` — round-trip test with a fake `browser` shim.

**Interfaces:**
- Consumes: `src/shared/types.ts`, `src/platform`.
- Produces:
  - Server: `registerHandler(method: string, handler: (...args: unknown[]) => Promise<unknown>)`, `startRpcServer()`.
  - Client: `rpc<T>(method: string, ...args: unknown[]): Promise<T>` (throws on `{ ok: false }`).

- [ ] **Step 1: Write failing round-trip test**

  `test/unit/rpc/rpc.test.ts`:
  ```ts
  import { describe, it, expect, vi } from 'vitest';

  // Build fake browser.runtime for both sides.
  type Listener = (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => boolean | void | Promise<void>;

  function makeFakeBrowser() {
    const listeners: Listener[] = [];
    return {
      runtime: {
        onMessage: { addListener: (l: Listener) => { listeners.push(l); } },
        sendMessage: async (msg: unknown) => {
          for (const l of listeners) {
            let response: unknown;
            const r = l(msg, {}, (v) => { response = v; });
            if (r === true) {
              // async — wait one tick for handler to call sendResponse
              await new Promise(res => setTimeout(res, 0));
              await new Promise(res => setTimeout(res, 0));
            }
            if (response !== undefined) return response;
          }
          return undefined;
        }
      }
    };
  }

  // Import lazily so we can inject the fake.
  const fake = makeFakeBrowser();
  vi.mock('../../../src/platform/index.js', () => ({ browser: fake }));

  const { registerHandler, startRpcServer } = await import('../../../src/background/rpc.js');
  const { rpc } = await import('../../../src/ui/shared/rpc.js');

  describe('rpc round-trip', () => {
    it('returns the handler value', async () => {
      registerHandler('ping', async () => 'pong');
      startRpcServer();
      await expect(rpc<string>('ping')).resolves.toBe('pong');
    });

    it('surfaces handler errors', async () => {
      registerHandler('boom', async () => { throw new Error('kaboom'); });
      startRpcServer();
      await expect(rpc<void>('boom')).rejects.toThrow('kaboom');
    });
  });
  ```

- [ ] **Step 2: Run, verify fail**

  Expected: modules not found.

- [ ] **Step 3: Implement protocol**

  `src/shared/rpc-protocol.ts`:
  ```ts
  import type { RpcRequest, RpcResponse } from './types.js';
  export type { RpcRequest, RpcResponse };

  export function isRpcRequest(x: unknown): x is RpcRequest {
    return typeof x === 'object' && x !== null
      && typeof (x as RpcRequest).method === 'string'
      && Array.isArray((x as RpcRequest).args);
  }
  ```

- [ ] **Step 4: Implement server**

  `src/background/rpc.ts`:
  ```ts
  import { browser } from '../platform/index.js';
  import { isRpcRequest, type RpcResponse } from '../shared/rpc-protocol.js';

  type Handler = (...args: unknown[]) => Promise<unknown>;
  const handlers = new Map<string, Handler>();

  export function registerHandler(method: string, handler: Handler): void {
    handlers.set(method, handler);
  }

  let started = false;
  export function startRpcServer(): void {
    if (started) return;
    started = true;
    browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!isRpcRequest(msg)) return false;
      const handler = handlers.get(msg.method);
      if (!handler) {
        const resp: RpcResponse = { ok: false, error: `unknown method: ${msg.method}` };
        sendResponse(resp);
        return false;
      }
      handler(...msg.args)
        .then((value) => { const r: RpcResponse = { ok: true, value }; sendResponse(r); })
        .catch((err) => {
          const message = err instanceof Error ? err.message : String(err);
          const r: RpcResponse = { ok: false, error: message };
          sendResponse(r);
        });
      return true; // async response
    });
  }
  ```

- [ ] **Step 5: Implement client**

  `src/ui/shared/rpc.ts`:
  ```ts
  import { browser } from '../../platform/index.js';
  import type { RpcRequest, RpcResponse } from '../../shared/rpc-protocol.js';

  export async function rpc<T = unknown>(method: string, ...args: unknown[]): Promise<T> {
    const req: RpcRequest = { method, args };
    const resp = (await browser.runtime.sendMessage(req)) as RpcResponse<T> | undefined;
    if (!resp) throw new Error(`no rpc response for ${method}`);
    if (!resp.ok) throw new Error(resp.error);
    return resp.value;
  }
  ```

- [ ] **Step 6: Rerun**

  Run: `pnpm test && pnpm lint && pnpm typecheck`
  Expected: pass.

- [ ] **Step 7: Commit**

  ```
  feat(rpc): typed message-passing wrapper with server + client

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 7: Background skeleton

**Files:**
- Create: `src/background/index.ts` — entry point; logs on install/startup, registers `ping` handler, starts RPC server.

**Interfaces:**
- Consumes: `platform`, `background/rpc`.
- Produces: nothing exported (background entry).

- [ ] **Step 1: Create the entry file**

  `src/background/index.ts`:
  ```ts
  import { browser } from '../platform/index.js';
  import { log } from '../shared/log.js';
  import { registerHandler, startRpcServer } from './rpc.js';

  browser.runtime.onInstalled.addListener(() => log.info('installed'));
  browser.runtime.onStartup?.addListener?.(() => log.info('startup'));

  registerHandler('ping', async () => 'pong');
  startRpcServer();

  log.info('background loaded');
  ```

- [ ] **Step 2: Lint + typecheck**

  Run: `pnpm lint && pnpm typecheck`
  Expected: pass.

- [ ] **Step 3: Commit**

  ```
  feat(background): skeleton entry with ping handler

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 8: Popup skeleton

**Files:**
- Create: `src/ui/popup/index.html`
- Create: `src/ui/popup/main.ts`
- Create: `src/ui/popup/styles.css`

**Interfaces:**
- Consumes: `ui/shared/rpc`.
- Produces: nothing exported.

- [ ] **Step 1: `src/ui/popup/index.html`**

  ```html
  <!doctype html>
  <html>
    <head>
      <meta charset="utf-8">
      <link rel="stylesheet" href="styles.css">
    </head>
    <body>
      <main id="app">
        <p id="status">Loading…</p>
      </main>
      <script type="module" src="main.js"></script>
    </body>
  </html>
  ```

- [ ] **Step 2: `src/ui/popup/styles.css`**

  ```css
  body { font: 13px system-ui, sans-serif; margin: 12px; min-width: 320px; }
  #status { margin: 0; }
  ```

- [ ] **Step 3: `src/ui/popup/main.ts`**

  ```ts
  import { rpc } from '../shared/rpc.js';

  async function boot() {
    const status = document.getElementById('status');
    if (!status) return;
    try {
      const reply = await rpc<string>('ping');
      status.textContent = reply;
    } catch (err) {
      status.textContent = `error: ${(err as Error).message}`;
    }
  }

  void boot();
  ```

- [ ] **Step 4: Lint + typecheck**

  Run: `pnpm lint && pnpm typecheck`
  Expected: pass.

- [ ] **Step 5: Commit**

  ```
  feat(popup): skeleton popup that pings background

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 9: Manifests

**Files:**
- Create: `manifests/chromium.json`
- Create: `manifests/firefox.json`
- Create: `manifests/README.md` — brief note that these are copied into `dist/<browser>/manifest.json` by the build.

**Interfaces:**
- Consumes: nothing.
- Produces: the two per-browser manifests that Task 11 copies into `dist/`.

- [ ] **Step 1: `manifests/chromium.json`**

  ```json
  {
    "manifest_version": 3,
    "name": "IntelliMark",
    "version": "2.0.0",
    "description": "Intelligent search across bookmarks, open tabs, and history.",
    "action": {
      "default_popup": "ui/popup/index.html",
      "default_icon": {
        "16": "assets/icons/im16.png",
        "48": "assets/icons/im48.png",
        "128": "assets/icons/im128.png"
      }
    },
    "background": {
      "service_worker": "background/index.js",
      "type": "module"
    },
    "permissions": ["bookmarks", "tabs", "history", "storage", "alarms", "scripting"],
    "omnibox": { "keyword": "bts" },
    "commands": {
      "_execute_action": {
        "description": "Open IntelliMark"
      }
    },
    "content_security_policy": {
      "extension_pages": "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'"
    },
    "icons": {
      "16": "assets/icons/im16.png",
      "48": "assets/icons/im48.png",
      "128": "assets/icons/im128.png"
    }
  }
  ```

- [ ] **Step 2: `manifests/firefox.json`**

  ```json
  {
    "manifest_version": 3,
    "name": "IntelliMark",
    "version": "2.0.0",
    "description": "Intelligent search across bookmarks, open tabs, and history.",
    "browser_specific_settings": {
      "gecko": { "id": "intellimark@malimome.dev", "strict_min_version": "115.0" }
    },
    "action": {
      "default_popup": "ui/popup/index.html",
      "default_icon": {
        "16": "assets/icons/im16.png",
        "48": "assets/icons/im48.png",
        "128": "assets/icons/im128.png"
      }
    },
    "background": {
      "scripts": ["background/index.js"],
      "type": "module"
    },
    "permissions": ["bookmarks", "tabs", "history", "storage", "alarms", "scripting"],
    "omnibox": { "keyword": "bts" },
    "commands": {
      "_execute_action": {
        "description": "Open IntelliMark"
      }
    },
    "content_security_policy": {
      "extension_pages": "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'"
    },
    "icons": {
      "16": "assets/icons/im16.png",
      "48": "assets/icons/im48.png",
      "128": "assets/icons/im128.png"
    }
  }
  ```

- [ ] **Step 3: Copy existing v1 icons into `assets/icons/`**

  ```bash
  mkdir -p assets/icons
  cp ui/im64.png  assets/icons/im48.png
  cp ui/im128.png assets/icons/im128.png
  cp ui/im64.png  assets/icons/im16.png
  ```
  (Placeholders — sizing can be corrected later. Files must exist so manifest is valid.)

- [ ] **Step 4: `manifests/README.md`**

  ```
  # Manifests

  `chromium.json` and `firefox.json` are copied to `dist/<browser>/manifest.json` by the build step.
  Do not edit `dist/` manifests directly.
  ```

- [ ] **Step 5: Commit**

  ```
  feat(manifest): add Chromium and Firefox MV3 manifests

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 10: esbuild config

**Files:**
- Create: `build/esbuild.config.mjs` — exports a `buildFor(browserId, { watch })` function.
- Modify: `package.json` — add `build:chromium`, `build:firefox`, `build` scripts.

**Interfaces:**
- Consumes: `src/**`.
- Produces: `dist/<browser>/{background/index.js, ui/popup/{main.js,index.html,styles.css}, manifest.json, assets/**}`.

- [ ] **Step 1: Add esbuild**

  Run: `pnpm add -D esbuild rimraf`

- [ ] **Step 2: `build/esbuild.config.mjs`**

  ```js
  import { build } from 'esbuild';
  import { cp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
  import { existsSync } from 'node:fs';
  import { resolve, dirname } from 'node:path';
  import { fileURLToPath } from 'node:url';

  const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

  const ENTRY_POINTS = {
    'background/index': 'src/background/index.ts',
    'ui/popup/main': 'src/ui/popup/main.ts'
  };

  const STATIC_COPIES = [
    { src: 'src/ui/popup/index.html', dst: 'ui/popup/index.html' },
    { src: 'src/ui/popup/styles.css', dst: 'ui/popup/styles.css' },
    { src: 'assets', dst: 'assets' }
  ];

  export async function buildFor(browserId, { watch = false } = {}) {
    if (!['chromium', 'firefox'].includes(browserId)) {
      throw new Error(`Unknown browser: ${browserId}`);
    }
    const outdir = resolve(ROOT, 'dist', browserId);
    await rm(outdir, { recursive: true, force: true });
    await mkdir(outdir, { recursive: true });

    const buildId = new Date().toISOString();

    await build({
      entryPoints: Object.entries(ENTRY_POINTS).map(([out, file]) => ({ in: file, out })),
      outdir,
      bundle: true,
      format: 'esm',
      target: 'es2022',
      platform: 'browser',
      sourcemap: true,
      define: {
        __BROWSER__: JSON.stringify(browserId),
        __BUILD_ID__: JSON.stringify(buildId),
        __MODEL_ID__: JSON.stringify('unset')
      },
      logLevel: 'info',
      watch
    });

    // Copy static assets
    for (const { src, dst } of STATIC_COPIES) {
      const from = resolve(ROOT, src);
      const to = resolve(outdir, dst);
      if (!existsSync(from)) continue;
      await mkdir(dirname(to), { recursive: true });
      await cp(from, to, { recursive: true });
    }

    // Copy manifest
    const manifestSrc = resolve(ROOT, 'manifests', `${browserId}.json`);
    const manifest = await readFile(manifestSrc, 'utf8');
    await writeFile(resolve(outdir, 'manifest.json'), manifest);
  }

  // CLI entry
  if (import.meta.url === `file://${process.argv[1]}`) {
    const browserArg = process.argv[2];
    await buildFor(browserArg);
  }
  ```

- [ ] **Step 3: Add build scripts**

  Update `package.json` `scripts`:
  ```json
  "build:chromium": "node build/esbuild.config.mjs chromium",
  "build:firefox": "node build/esbuild.config.mjs firefox",
  "build": "pnpm build:chromium && pnpm build:firefox"
  ```

- [ ] **Step 4: Build**

  Run: `pnpm build`
  Expected: `dist/chromium/` and `dist/firefox/` populated with `manifest.json`, `background/index.js`, `ui/popup/*`, `assets/`.

- [ ] **Step 5: Manual sanity check (do NOT commit until this passes)**

  Run: `ls -R dist/chromium && ls -R dist/firefox`
  Expected: both trees contain manifest.json and background/index.js.

- [ ] **Step 6: Commit**

  ```
  feat(build): esbuild pipeline producing per-browser dist/

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 11: Packaging + zip

**Files:**
- Create: `build/package.mjs` — after `buildFor`, produces `dist/<browser>.zip`.
- Modify: `package.json` — add `package` script.

**Interfaces:**
- Consumes: `build/esbuild.config.mjs`.
- Produces: `dist/chromium.zip`, `dist/firefox.zip`.

- [ ] **Step 1: Add zip lib**

  Run: `pnpm add -D adm-zip @types/adm-zip`

- [ ] **Step 2: `build/package.mjs`**

  ```js
  import AdmZip from 'adm-zip';
  import { resolve, dirname } from 'node:path';
  import { fileURLToPath } from 'node:url';
  import { buildFor } from './esbuild.config.mjs';

  const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

  async function packageFor(browserId) {
    await buildFor(browserId);
    const zip = new AdmZip();
    zip.addLocalFolder(resolve(ROOT, 'dist', browserId));
    const out = resolve(ROOT, 'dist', `${browserId}.zip`);
    zip.writeZip(out);
    console.log(`wrote ${out}`);
  }

  const target = process.argv[2] ?? 'all';
  if (target === 'all') {
    await packageFor('chromium');
    await packageFor('firefox');
  } else {
    await packageFor(target);
  }
  ```

- [ ] **Step 3: Add package script**

  ```json
  "package": "node build/package.mjs all"
  ```

- [ ] **Step 4: Run**

  Run: `pnpm package`
  Expected: `dist/chromium.zip` and `dist/firefox.zip` exist and are non-empty.

- [ ] **Step 5: Commit**

  ```
  feat(build): zip dist outputs for store submission

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 12: Bundle-size gate

**Files:**
- Create: `build/check-sizes.mjs` — reads each entry-point output from both browsers, gzip-measures, fails if over budget.
- Modify: `package.json` — add `check:size` script.

**Interfaces:**
- Consumes: `dist/**` (must be built first).
- Produces: exits non-zero on budget violation.

Budgets (from Global Constraints):
- `background/index.js` < 100 KB gz
- `ui/popup/main.js` < 50 KB gz
- (options bundle not yet emitted; gate ignores absent files but warns.)

- [ ] **Step 1: `build/check-sizes.mjs`**

  ```js
  import { readFile } from 'node:fs/promises';
  import { existsSync } from 'node:fs';
  import { gzipSync } from 'node:zlib';
  import { resolve, dirname } from 'node:path';
  import { fileURLToPath } from 'node:url';

  const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

  const BUDGETS_KB = {
    'background/index.js': 100,
    'ui/popup/main.js': 50,
    'ui/options/main.js': 60
  };

  async function gzKB(path) {
    const bytes = await readFile(path);
    return gzipSync(bytes).byteLength / 1024;
  }

  let failed = false;
  for (const browser of ['chromium', 'firefox']) {
    for (const [rel, budget] of Object.entries(BUDGETS_KB)) {
      const path = resolve(ROOT, 'dist', browser, rel);
      if (!existsSync(path)) { console.warn(`(skip) ${browser}/${rel} not built`); continue; }
      const size = await gzKB(path);
      const mark = size > budget ? '❌' : '✅';
      console.log(`${mark} ${browser}/${rel}: ${size.toFixed(1)} KB gz (budget ${budget})`);
      if (size > budget) failed = true;
    }
  }
  if (failed) process.exit(1);
  ```

- [ ] **Step 2: Add script**

  ```json
  "check:size": "node build/check-sizes.mjs"
  ```

- [ ] **Step 3: Run**

  Run: `pnpm build && pnpm check:size`
  Expected: all present entries pass (small skeleton).

- [ ] **Step 4: Commit**

  ```
  feat(build): bundle-size gate enforcing spec budgets

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 13: CI workflow

**Files:**
- Create: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: all scripts from prior tasks.
- Produces: CI green on `push` / `pull_request` to any branch.

- [ ] **Step 1: `.github/workflows/ci.yml`**

  ```yaml
  name: CI
  on:
    push: { branches: ['**'] }
    pull_request: { branches: ['**'] }

  jobs:
    build-and-test:
      runs-on: ubuntu-latest
      steps:
        - uses: actions/checkout@v4
        - uses: pnpm/action-setup@v4
          with: { version: 9.12.3 }
        - uses: actions/setup-node@v4
          with:
            node-version-file: .nvmrc
            cache: pnpm
        - run: pnpm install --frozen-lockfile
        - run: pnpm lint
        - run: pnpm typecheck
        - run: pnpm test
        - run: pnpm package
        - run: pnpm check:size
        - uses: actions/upload-artifact@v4
          with:
            name: dist-zips
            path: dist/*.zip
  ```

- [ ] **Step 2: Commit**

  ```
  ci: lint, typecheck, test, build, size-check, upload zips

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Task 14: Developer README

**Files:**
- Modify: `README.md` — replace the single-line stub with a developer setup guide.

**Interfaces:**
- Consumes: everything.
- Produces: docs.

- [ ] **Step 1: Rewrite `README.md`**

  ```markdown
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
  ```

- [ ] **Step 2: Commit**

  ```
  docs: developer README covering setup, load-unpacked, and rules

  Co-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>
  ```

---

## Phase 0 Acceptance (verify before declaring Phase 0 done)

- [ ] `pnpm install && pnpm lint && pnpm typecheck && pnpm test && pnpm package && pnpm check:size` succeeds on a fresh clone.
- [ ] `dist/chromium.zip` and `dist/firefox.zip` exist.
- [ ] Loading `dist/chromium/` into Chromium shows `pong` in the popup (manual, screenshot in PR).
- [ ] Loading `dist/firefox/` into Firefox shows `pong` in the popup (manual, screenshot in PR).
- [ ] Attempting `import 'webextension-polyfill'` in a file outside `src/platform/` fails `pnpm lint`.
- [ ] CI green on the branch.
