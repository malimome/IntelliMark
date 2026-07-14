# Firefox E2E Tests — README

## Status

**Launcher smoke-test: ✓ implemented**  
**Driver-based popup flow: ⏸ deferred to post-beta**

---

## What runs today

`pnpm test:e2e:firefox` does the following:

1. **Builds** both extensions with `E2E=1` (includes the `e2e-seed` RPC).
2. **Launches** Firefox using `web-ext run --source-dir=dist/firefox` via a subprocess.
3. **Waits** 5 seconds for the extension to boot.
4. **Asserts** the launch completed without hard errors (checks stderr for failure strings).
5. **Runs** `basic.mjs` which validates that the E2E build artifacts exist and are correct.

This is a **launcher smoke-test**: it proves the built extension can be loaded into Firefox
without crashes. It does not automate the popup UI.

---

## Why popup automation is deferred

Firefox MV3 popup automation via geckodriver + WebdriverIO requires:

- A stable MV3 extension driver path in geckodriver (support is in-progress as of Firefox 130+).
- Marionette/RDP wiring for `browser.action.openPopup()` — not available without `--enable-experimental-api-debugging`.
- CI setup with Xvfb (headless) _and_ a signed or temporarily-side-loaded extension.

The combination of these requirements makes a fully automated popup flow fragile and high-maintenance for a beta milestone. The Chromium E2E (Playwright, T17) already validates the full happy path end-to-end. Firefox popup automation will be added in a post-beta iteration once geckodriver MV3 support stabilises.

---

## Local setup

```bash
# Install Firefox if not present
# Ubuntu/Debian:  sudo apt install firefox
# macOS:          brew install --cask firefox

# Build with E2E flag
pnpm build:e2e

# Run the Firefox smoke-test
pnpm test:e2e:firefox
```

---

## Future: full driver-based test

When ready, the driver flow will mirror `test/e2e/chromium/basic.spec.ts`:

1. Launch `web-ext run` with `--verbose`.
2. Connect geckodriver to the Firefox RDP port.
3. Use WebdriverIO to navigate to `moz-extension://<id>/ui/popup/index.html`.
4. Inject `e2e-seed` via `browser.runtime.sendMessage`.
5. Fill the search input, assert result rows appear.

Relevant tracking: geckodriver MV3 extension popup — https://bugzilla.mozilla.org/show_bug.cgi?id=1843766
