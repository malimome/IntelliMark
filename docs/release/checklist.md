# Release checklist

Manual promotion steps. No automated store credentials in CI.

## v2.2.0-beta.1 (Phase 4)

- [x] Version bumped: `package.json` 2.2.0-beta.1, `manifests/chromium.json` 2.2.0/2.2.0-beta.1, `manifests/firefox.json` 2.2.0/2.2.0-beta.1
- [x] CHANGELOG.md created with v2.2.0-beta.1 entry
- [x] Release notes written (`docs/release-notes/v2.2.0-beta.1.md`)
- [x] Test suite green (743 tests, all pass)
- [x] Bundle budget honored (background 69.8 KB gz / 100 KB budget; popup 15.7 KB gz / 40 KB budget)
- [ ] Tag + GitHub Release: `git tag v2.2.0-beta.1 && git push --tags` (manual — human step)
- [ ] Attach chromium.zip and firefox.zip to GitHub Release; mark as pre-release
- [ ] CWS + AMO upload (if distributing externally)

## v2.1.0-beta.1 (Phase 3)

- [ ] Version bumped: `package.json` 2.1.0-beta.1, `manifests/chromium.json` 2.1.0/2.1.0-beta.1, `manifests/firefox.json` 2.1.0
- [ ] Release notes written (`docs/release-notes/v2.1.0-beta.1.md`)
- [ ] Test suite green (574 tests, all pass)
- [ ] Bundle budget honored (background 61.3 KB, popup 23.4 KB, options 10.1 KB, snippet 14.4 KB)
- [ ] E2E green: Chromium ✓, Firefox (E2E deferred to post-beta)
- [ ] Schema migration tested: v1 → v2 by-itemId + by-canonicalUrl indices auto-create on open

## v2.0.0-beta.1 (archived)

Manual promotion steps. No automated store credentials in CI.

## Pre-flight
- [ ] `pnpm install --frozen-lockfile`
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:eval`
- [ ] `pnpm build && pnpm package && pnpm check:size`
- [ ] `pnpm test:e2e:chromium` locally (CI covers this too)
- [ ] Verify `package.json` shows `2.0.0-beta.1`, `manifests/chromium.json` shows `version: 2.0.0` with `version_name: 2.0.0-beta.1`, and `manifests/firefox.json` shows `version: 2.0.0` (AMO conveys beta status via listing metadata rather than the manifest)
- [ ] Verify `docs/release-notes/v2.0.0-beta.1.md` exists and reads correctly
- [ ] Sanity install: unpack `dist/chromium.zip` into a clean Chrome profile, run the onboarding wizard, run one query
- [ ] Same for Firefox via about:debugging

## Tag + release
- [ ] `git tag v2.0.0-beta.1 && git push --tags`
- [ ] Wait for CI green; download `dist-zips` artifact
- [ ] Draft a GitHub Release from the tag; attach `chromium.zip` and `firefox.zip`; paste release notes; mark as pre-release

## Store upload
- [ ] Chrome Web Store: create an unlisted item; upload `chromium.zip`; note the pending review time
- [ ] Mozilla AMO: submit `firefox.zip` as unlisted; sign with the developer account
- [ ] Distribute the CWS unlisted URL and AMO install link privately to the beta testers

## Rollback
- [ ] If a blocker surfaces, unpublish the CWS listing and revoke the AMO signing; users on the beta continue on their installed copy until a fix ships as `2.0.0-beta.2`
