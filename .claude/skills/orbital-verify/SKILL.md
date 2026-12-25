---
name: orbital-verify
description: Use before declaring any Orbital code change complete. Selects the correct lint/test/build checks, warns about Makefile scope limits, and keeps verification honest.
---

# Orbital Verify

## When to use

- After any implementation or fix, before the final response.
- When unsure which checks are relevant or whether a failure is pre-existing.

## Orient

- Read `Makefile` and the relevant `package.json` scripts first.
- Check whether the change touches frontend, backend, Electron, tests, or CI.
- Ask whether the user wants to run heavy or manual verification themselves.

## Workflow

1. Run `make lint` and `make build`.
2. For backend-only changes, run `make test-backend` (hermetic Go unit tests, the same set PR CI runs). If the change touches `internal/service/chatstore/` or anything else that talks to Meilisearch, also run `make test-integration` (starts the dev Meilisearch container; tests use the `integration` build tag and throwaway indexes). `make test` is the Docker/Playwright e2e suite; run it only when the change needs browser/e2e coverage or the user asks.
3. For frontend changes, `make lint` covers changed and untracked files; use `make lint-full` to lint all sources. Typechecking (frontend + Electron) always covers the whole project.
4. For frontend changes, run `cd frontend && pnpm typecheck` and determine whether errors are new or part of the known baseline.
5. For UI changes with Playwright coverage, run just the affected specs: `cd frontend && npx playwright test tests/e2e/<spec>.ts --reporter=line`. The config starts its own throwaway backend (wiped `orbital-e2e.db`, `text_messages_playwright` index) and reuses a running dev server on :3000, so it never touches dev data. Text-channel specs skip unless Meilisearch is up (`make meili-up`; attachments also need `make garage-up`). Mobile specs use `test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })` and the `longPress` / `loginMobile` helpers from `tests/e2e/_helpers.ts`. The mobile layout keeps a hidden copy of the sidebar, so pick room cards with `.locator("visible=true")` (or `.room-card:visible`). When a spec fails, check whether it also fails on `HEAD` (a scratch `git worktree` with `frontend/node_modules` and `.env` symlinked) before blaming the change.
6. If the diff touches shell paths (`electron/main/`, `electron/preload/`, `mobile/android/`, `capacitor.config.ts`, `@capacitor/*` deps), confirm `shell-api.json` was bumped (`./scripts/check-shell-api.sh`, also part of `make lint`). For OTA update code, run `make test-ota`.
7. If the diff touches `mobile/android/` (Java, manifest, Gradle files), run `make build-android-dev`: `make build` and `make lint` never compile the native code. When the manifest changed, check the merged result in `mobile/android/app/build/intermediates/merged_manifest*/**/AndroidManifest.xml` (e.g. that a `tools:node="remove"` took effect and that only one app service handles `com.google.firebase.MESSAGING_EVENT`; Firebase's own fallback at priority -500 is expected).
8. Report exactly what ran, what passed, and what was skipped.

## Live API checks with an administrator or the superadmin

There is no dev seed user and no special account. Do not touch the user's dev database (`backend/data/orbital.db`); run a throwaway instance instead:

1. From `backend/`: `SUPERADMIN_KEY=<at least 32 characters> SERVER_PORT=8091 DATABASE_PATH=<scratch>/e2e.db MEILI_INDEX=text_messages_e2e go run ./cmd/server` (background).
2. Register users with `POST /api/auth/register` (`email`, `nickname`, `password`).
3. Call `/api/superadmin/*` with `Authorization: Superadmin <key>`. To give a user every permission, create a role with `permissions: 1`, move it to the top and assign it (`grantAdministrator` in `scripts/lib-superadmin.mjs`).
4. Log in with `POST /api/auth/login` (`login`, `password`) to get fresh tokens; WS uses `/ws?token=...`.
5. Afterwards stop the instance, delete the scratch index (`DELETE /indexes/text_messages_e2e` on Meilisearch) and the scratch directory.

## Guardrails

- Never build frontend/backend manually; use the Makefile.
- Do not fix unrelated pre-existing failures.
- Do not leave temporary configs or scripts behind.
- Do not run e2e or destructive tests against user data/services without permission.

## References

- `Makefile`, `frontend/package.json`, `frontend/playwright.config.ts`
- `frontend/tests/e2e/`, `backend/**/*_test.go` (integration tests: `//go:build integration`)
