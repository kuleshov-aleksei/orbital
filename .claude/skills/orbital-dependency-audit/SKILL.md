---
name: orbital-dependency-audit
description: Use when reviewing a Renovate/Dependabot PR or any package, lockfile, Go module, or runtime-image update in Orbital. Verifies bot legitimacy, checks release-note breaking changes against actual project usage, and runs install/lint/test/build verification without touching unrelated code.
---

# Orbital Dependency Audit

## When to use

- A Renovate/Dependabot PR needs review or a dependency branch must be validated.
- `package.json`, `pnpm-lock.yaml`, `go.mod`/`go.sum`, Android Gradle files (`mobile/android/**`), or a pinned runtime image changes.
- Someone asks whether an update is safe, legitimate, or breaking.

## Orient

- Read `renovate.json` first; know the grouping, release-age, range, and automerge policy.
- Get the exact diff and the base branch:
  `git log --oneline -5`, `git branch --show-current`, `git merge-base origin/main HEAD`.
- Prefer `git show <commit>` / `git diff <base>..<head>` over re-reading whole lockfiles.
- `gh` may not be installed; fall back to fetching the PR page or relying on the local branch.

## Step 1 — Legitimacy

Confirm this is the real bot and only expected files changed:

- Author is `renovate[bot] <29139614+renovate[bot]@users.noreply.github.com>` (or Dependabot's official identity).
- Branch name and commit message match the bot; one commit on top of the base is normal.
- Diff touches only dependency/build files: `package.json`, lockfiles, `go.mod`/`go.sum`, Android Gradle files (`build.gradle`, `gradle-wrapper.properties`), Dockerfiles, compose files, CI dependency pins.
- No source, workflow, `renovate.json`, or script changes.
- No **new** direct packages, lifecycle scripts (`preinstall`/`postinstall`/`prepare`), or non-registry sources (`tarball:`, `git:`, `file:`, `link:`, custom registries).
- New npm entries have normal registry integrity hashes; `go.sum` has both `h1` and `/go.mod` hashes.
- Pinned images are updated consistently everywhere they appear.
- Local `git log -1 --format='%G?'` returning `E` only means the signing key is absent locally, not a bad signature. Cross-check author/committer.
- HARD stop if legitimacy check fails

## Step 2 — Release notes and project impact

Enumerate **every** bump (including transitive duplicates) and classify patch/minor/major.

- Patch releases: normally safe; still read the notes for behavioural changes.
- Minor/major: find breaking changes, deprecations, engine/runtime floor changes, and new lint rules.
- Detect no-op range bumps: if the lockfile already resolved the target version, there is no runtime change.
- **Go `/vN` "majors" can be stale tags.** If Renovate *adds* `example.com/mod/vN` next to the existing v1 line instead of replacing it, check:
  - the vN tag's date and `go` directive (e.g. `pion/rtp/v2 v2.0.0` is a 2020 tag with `go 1.13`; upstream master is back on the v1 path);
  - whether anything imports the `/vN` path (`grep -rn '<module>/vN' backend --include='*.go'`);
  - `cd backend && go mod tidy -diff`, which only prints changes. If it drops the line, the bump is dead weight.
  - In that case go.sum usually has only the `/go.mod` hash. Block it in `renovate.json` with `allowedVersions: "<N"` (see the `pion/rtp` rule) rather than merging.
- **Android Gradle Plugin (AGP) / Gradle majors** (`mobile/android/build.gradle`, `gradle-wrapper.properties`): read the AGP release notes for changed defaults and removed APIs. AGP 9 turned `resValues` off by default and rejects `proguard-android.txt`. Check which build-tools version the new AGP defaults to and update `"build-tools;X"` in `docker/Dockerfile.android` to match.
- **Capacitor majors** (`@capacitor/*`): Renovate bumps only the npm packages, never the native project, so the PR alone usually doesn't build.
  - Read `https://capacitorjs.com/docs/updating/<N>-0` (and `/updating/plugins/<N>-0` for removed Java APIs) directly; Context7 may only have older guides.
  - Diff our Android files against the templates the new CLI ships: extract `frontend/node_modules/@capacitor/cli/assets/android-template.tar.gz` and `capacitor-cordova-android-plugins.tar.gz` into a scratch dir, `diff` `variables.gradle`, `settings.gradle`, `build.gradle`, `app/build.gradle`, then delete the scratch dir. The 9.0 upgrade needed minSdk/compileSdk/androidx values, explicit `def x = rootProject.ext.x` lines in `app/build.gradle`, and the stale Cordova module removed.
  - Grep `mobile/android/app/src/main/java` for the removed Java APIs, and check plugin default changes against `frontend/capacitor.config.ts` (e.g. SplashScreen `launchFadeOutDuration`, SystemBars `insetsHandling`).
  - A new compileSdk needs its platform in the `sdkmanager --install` line of `docker/Dockerfile.android`.
  - Any `@capacitor/*` upgrade is a shell change: bump `"android"` in `shell-api.json` (AGENTS.md).
- Map each package to real usage, e.g. `rg -n 'from "<pkg>"' frontend/src electron`.
- For lint plugins, compare new rules against the enabled presets (`flat/recommended`, `essential`, `strongly-recommended`) and note false-negative fixes that can surface old issues.
- For icon sets, verify the icons actually used still exist.
- For runtime images (LiveKit, Playwright, Go), check config-schema or platform-behaviour changes, not just the version.
- **Pins that must move together** (PR CI builds no images, so it can't catch these):
  - The Playwright image in `docker/Dockerfile.playwright` must equal the `@playwright/test` version resolved in `frontend/pnpm-lock.yaml`, not just the `package.json` range.
  - Every Go builder image must be at least the `go` line of the `go.mod` it builds (`backend/`, `official-bots/*/`): they run with `GOTOOLCHAIN=local`.
  - The `eclipse-temurin` major in `docker/Dockerfile.android` must equal the JDK in `ANDROID_JAVA_HOME` (`Makefile`, `scripts/sandbox-setup.sh`).
- **Shell bump**: run `scripts/check-shell-api.sh origin/main`. Electron and `@capacitor/*` updates and `mobile/android/**` changes need a `shell-api.json` bump, which Renovate never makes. It forces a full reinstall for every user, so confirm it with the user.
- State explicitly whether any application code change is required. Usually it is **not**.

## Step 3 — Verification

0. **Disk space:** `df -h / /var/lib/docker`. In the sandbox a cold Go build needs about 5 GB on `/`, and the Playwright image about 10 GB of Docker disk. If short, point `GOCACHE`/`GOTMPDIR` at a git-ignored folder in the repo (delete it afterwards), and ask the user before pruning Docker build cache.
1. **Install:** `make install`.
   - Then check `git status --short` / `git diff --stat`; there must be no lockfile or `go.sum` drift.
   - If pnpm rewrites the lockfile due to a local/Docker version mismatch, treat it as an environment artifact and verify with `--frozen-lockfile` instead.
2. **Lint:** `make lint` (frontend changed files + backend).
   - If `golangci-lint` is missing, run `go vet ./...` and report the substitution.
   - Run `make lint-full` to exercise all frontend sources, since plugin updates can surface latent issues.
   - `lint-full` uses `--fix`: inspect `git status`, and revert unrelated auto-fixes with `git checkout -- <file>`.
3. **Lint baseline (when `lint-full` fails):** determine whether failures are new.
   - Old plugin versions often remain in `frontend/node_modules/.pnpm/`.
   - Create a temporary config copy in `frontend/` that imports the old plugin, run `eslint --no-fix`, diff normalized output, then **delete the temp config**.
   - Identical findings mean the failures are pre-existing, not caused by the PR.
4. **Typecheck / unit tests:** `cd frontend && pnpm run typecheck` and `pnpm exec vitest run src`.
   - The repo has a known red typecheck baseline; do not "fix" unrelated errors.
   - Do not run bare `pnpm test`; it also picks up Playwright specs.
5. **Build:** `make build`.
6. **Tests:** `make test` (Playwright in Docker + backend `go test ./...`).
   - If Docker fails with `failed to add the host ... pair interfaces` or similar bridge/veth errors, rerun the built image with host networking:
     ```bash
     docker run --rm --network host --shm-size=1g --ipc=host \
       -e PLAYWRIGHT_SUMMARY_ONLY=1 \
       -v "$PWD/frontend/playwright-report:/app/frontend/playwright-report" \
       -v "$PWD/frontend/test-results:/app/frontend/test-results" \
       orbital-playwright-tests
     ```
7. **Android** (required when `mobile/android/**` or `@capacitor/*` changed): `make build-android`.
   - This also covers the release variant's ProGuard config: `cd mobile/android && JAVA_HOME=/usr/lib/jvm/java-25-openjdk ./gradlew assembleRelease` (unsigned without a keystore).
   - To check the app name, run `aapt2 dump badging` on the APK; expect `application-label:'The Orbital'`.
   - Also check `minSdkVersion`/`targetSdkVersion` in `aapt2 dump badging` after an SDK level change.
   - If Gradle fails with "Failed to install ... SDK directory is not writable", a required build-tools or platform package isn't installed, and `/opt/android-sdk` is root-owned.
     - Gradle prints the exact package name (e.g. compileSdk 37 is `platforms;android-37.0`, not `android-37`). Ask the user to run `sudo sdkmanager --install "<that name>"` and use the same name in `docker/Dockerfile.android`.
     - Meanwhile, verify with a scratchpad Gradle init script that sets `buildToolsVersion` to an installed version (`--init-script <path>`), and delete it afterwards. Report this substitution.
   - Build the CI image too when `docker/Dockerfile.android`, the JDK, Gradle/AGP or the SDK packages change: PR CI never builds it. It needs signing and Firebase secrets, but throwaway ones work (never use the real keystore). About 10 minutes with a cold cache, so run it in the background:
     ```bash
     T="$(mktemp -d)"   # outside the repo
     "$ANDROID_JAVA_HOME/bin/keytool" -genkeypair -keystore "$T/test.jks" -storetype PKCS12 \
       -alias test -storepass throwaway -keyalg RSA -keysize 2048 -validity 30 -dname CN=test
     cat > "$T/google-services.json" <<'JSON'
     {"project_info":{"project_number":"123456789012","project_id":"dummy","storage_bucket":"dummy.appspot.com"},
      "client":[{"client_info":{"mobilesdk_app_id":"1:123456789012:android:0123456789abcdef",
        "android_client_info":{"package_name":"app.orbital"}},
        "oauth_client":[],"api_key":[{"current_key":"dummy-key"}],
        "services":{"appinvite_service":{"other_platform_oauth_client":[]}}}],
      "configuration_version":"1"}
     JSON
     KSP=throwaway KSA=test docker build --progress=plain \
       --secret id=android_keystore,src="$T/test.jks" \
       --secret id=android_keystore_password,env=KSP \
       --secret id=android_key_alias,env=KSA \
       --secret id=google_services,src="$T/google-services.json" \
       --build-arg VERSION=0.0.1 --build-arg VERSION_CODE=1 \
       -t orbital-android-test -f docker/Dockerfile.android .
     docker create --name orbital-android-test orbital-android-test
     docker cp orbital-android-test:/app/release "$T/release"
     ```
     Check `$T/release/Orbital-0.0.1.apk` with `aapt2 dump badging` and `apksigner verify --print-certs` (expect `CN=test`), and that `$T/release/ota` exists. Then clean up: `docker rm orbital-android-test`, `docker rmi orbital-android-test`, `rm -rf "$T"`.
8. Optional heavy checks: screenshot Playwright suite and `make build-electron-linux` when Electron/venmic/dbus changed.

## Guardrails

- Never commit, amend, push, or install new packages.
- Do not fix unrelated pre-existing lint/typecheck/test failures.
- Do not leave temporary configs, scripts, or downloaded artifacts behind.
- Do not report a red baseline as a regression; separate PR-specific results from known baseline.
- Do not run e2e or destructive tests against real user data or production services.

## Reporting

- Lead with a legitimacy verdict and the evidence.
- Give a per-package table: update, type, breaking?, project impact.
- Give a verification table: command, result, and whether the failure is PR-specific or pre-existing.
- State directly whether code changes are required (usually no).
- Mention environment substitutions (missing `golangci-lint`, host-network fallback).
- Stop before committing; the user decides whether to merge.

## References

- `renovate.json`
- `Makefile`, `scripts/run-tests.sh`
- `frontend/package.json`, `frontend/pnpm-lock.yaml`, `frontend/eslint.config.js`
- `electron/package.json`, `electron/pnpm-lock.yaml`
- `backend/go.mod`, `backend/go.sum`
- `mobile/android/build.gradle`, `mobile/android/app/build.gradle`, `mobile/android/gradle/wrapper/gradle-wrapper.properties`
- `docker-compose.dev.yml`, `docker/docker-compose.deploy.yml`, `docker/Dockerfile.playwright`, `docker/Dockerfile.android`
- `.claude/skills/orbital-verify/SKILL.md`
- `docs/notes/MIGRATION_TO_S3.md`
