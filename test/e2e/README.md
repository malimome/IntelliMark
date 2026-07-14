# IntelliMark E2E Tests

## Overview

| Browser  | Driver          | Status            | Script                   |
|----------|-----------------|-------------------|--------------------------|
| Chromium | Playwright      | ✓ Full happy path | `pnpm test:e2e:chromium` |
| Firefox  | web-ext (smoke) | ⚠ Launcher only   | `pnpm test:e2e:firefox`  |

Firefox popup automation is deferred to post-beta — see `firefox/README.md`.

---

## Prerequisites

### Chromium (Playwright)

```bash
# Install Playwright + Chromium browser binary
npx playwright install chromium --with-deps
```

> **Note:** Do NOT add `playwright install` to `postinstall` in `package.json`.
> Browser binaries are only installed at test time (locally) or in CI.

### Firefox (smoke-test)

Firefox must be installed and available on `$PATH`.

```bash
# Ubuntu/Debian
sudo apt install firefox

# macOS
brew install --cask firefox
```

---

## Running E2E tests

### Step 1: Build with E2E flag

```bash
pnpm build:e2e
```

This sets `__E2E__=true` so the `e2e-seed` RPC handler is included in the
extension bundles.

### Step 2: Run Chromium tests

```bash
pnpm test:e2e:chromium
# Includes build:e2e automatically
```

### Step 3: Run Firefox smoke-test

```bash
pnpm test:e2e:firefox
# Includes build:e2e automatically
```

---

## What the Chromium spec tests

`test/e2e/chromium/basic.spec.ts` runs a single happy-path smoke test:

1. Launch Chromium with `--load-extension=dist/chromium`.
2. Wait for the background service worker to boot.
3. Close the onboarding tab that opens on install.
4. Seed 23 items (20 bookmarks + 3 tabs) via the `e2e-seed` test RPC.
5. Poll `top-domains` until the IDB writes are visible.
6. Open the popup page, type `"rust"`, assert result rows appear.

---

## E2E seed data

`src/e2e/seed-data.ts` contains the 23 deterministic test items. It is only
imported when `__E2E__=true` — esbuild's dead-code elimination strips it from
production bundles.

The `e2e-seed` RPC handler is registered in `src/background/index.ts` under
the same `__E2E__` guard.

---

## CI

The `e2e` job in `.github/workflows/ci.yml` runs after `build-and-test` and
uses a matrix strategy for both browsers:

```yaml
matrix:
  browser: [chromium, firefox]
```

- **Chromium:** installs the Playwright browser binary via `npx playwright install --with-deps chromium`.
- **Firefox:** uses the pre-installed Firefox on `ubuntu-latest`.
- Both jobs have `continue-on-error: true` so E2E flakes don't block PRs during the beta.

---

## Troubleshooting

### "Extension ID not found" in Playwright

Make sure you ran `pnpm build` (or `pnpm build:e2e`) before running the tests.
The `dist/chromium` directory must exist.

### "web-ext: command not found"

Run `pnpm install` to ensure `web-ext` is installed.

### Playwright: "Executable doesn't exist"

Run `npx playwright install chromium --with-deps`.
