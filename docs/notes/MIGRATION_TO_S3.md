# Electron auto-updates on self-hosted Garage S3

The desktop app's update feed moved from GitHub Releases to our self-hosted
Garage S3 (served publicly over Traefik) in the 2.55.0 "bridge" release, and
GitHub releases no longer carry build artifacts at all. This document records
how the feed works and why, so a future change does not strand clients.

## Why this works the way it does

The update feed URL is **baked into every build** as `resources/app-update.yml`
by electron-builder (from the `publish` block in `electron/electron-builder.json`).
A running client only ever reads the feed from the URL baked into *its own*
binary:

- Every client built before this migration has
  `provider: github, owner: kuleshov-aleksei, repo: orbital` baked in. It will
  only ever ask GitHub.
- Every client built after the switch has
  `provider: generic, url: <UPDATE_URL>, useMultipleRangeRequest: false` baked
  in. It will only ever ask S3.

So the migration is: deliver **one** build through the old channel (GitHub)
whose binary now points at S3. After it installs, that client reads S3 forever.
This is the "bridge" release.

Two important provider facts (verified in `electron-updater@6.8.11`):

- **Generic (S3) provider** fetches `<UPDATE_URL>/latest.yml` and resolves every
  file relative to that root. A missing `latest.yml` throws
  `ERR_UPDATER_CHANNEL_FILE_NOT_FOUND`. **All artifacts must live at the bucket
  root.**
- **GitHub provider** (non-prerelease) calls `GET /releases/latest`, which
  returns the newest **non-draft, non-prerelease** release, then fetches
  `latest.yml` from *that* release only. It does **not** fall back to an older
  release that happens to contain `latest.yml`. It also builds every artifact
  URL itself (`/download/<tag>/<file name>`, see `GitHubProvider.resolveFiles`),
  so absolute S3 URLs in the manifest do **not** help: a release without the
  binaries strands old clients (see "Old GitHub clients" below).

Garage's website endpoint supports single-range requests (`206`) but ignores
multi-range, hence `useMultipleRangeRequest: false`.

## Current state — S3 only

Every artifact is published only to S3. The GitHub release is a body-only
draft: it exists purely as the manual promotion gate for
`publish-electron.yml` (and as the place release notes are written).

### Bucket layout (`<S3_BUCKET>`, served at `https://orbital-updates.encamy.com/`)

```
Orbital-Setup-<version>.exe
Orbital-Setup-<version>.exe.blockmap
Orbital-<version>.AppImage
Orbital-<version>.apk          # Android, signed release; no update manifest
latest.yml
latest-linux.yml
ota-electron.json              # over-the-air frontend manifests (see "OTA frontend")
ota-android.json
ota/<electron|android>/files/<sha256>
_staging/<version>/latest.yml
_staging/<version>/latest-linux.yml
_staging/<version>/ota-electron.json
_staging/<version>/ota-android.json
models/dfn3/<build id>/        # DeepFilterNet3 noise suppression (noise-suppression/dfn3/README.md)
```

`models/` is not part of a release: `scripts/upload-noise-model.sh` fills it by hand, before the
frontend with that build id is deployed. Browsers fetch it from other origins, so the bucket has a
CORS rule (`GET`/`HEAD` from `*`); the script adds it. The model archive must be served without
`Content-Encoding`.

`latest.yml` / `latest-linux.yml` use **relative filenames**, resolved against
the feed root (`UPDATE_URL`), so the binaries must sit at the bucket root next
to the manifests.

### Two distinct URLs (do not mix them)

| Secret | Value | Used by | TLS |
|---|---|---|---|
| `UPDATE_URL` | `https://orbital-updates.encamy.com/` | the app (baked into `app-update.yml`) | yes (public) |
| `S3_ENDPOINT` | `http://nas:30188` | CI only (upload/promote/retention) | no (internal LAN) |

`UPDATE_URL` is baked at build time — changing it later requires a rebuild (or a
runtime `autoUpdater.setFeedURL` override).

### Secrets (GitHub repo secrets)

`UPDATE_URL`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION` (Garage region, `garage`),
`S3_ACCESS_KEY` (Garage access key id), `S3_SECRET_KEY` (Garage secret), plus
`VITE_BACKEND_URL` and `UAT_TOKEN`. `UAT_TOKEN` is a PAT on purpose:
releases created with `GITHUB_TOKEN` do not trigger workflows, and publishing
the draft must trigger `publish-electron.yml`.

CI maps the S3 secrets to the AWS CLI environment
(`S3_ACCESS_KEY → AWS_ACCESS_KEY_ID`, `S3_SECRET_KEY → AWS_SECRET_ACCESS_KEY`,
`S3_REGION → AWS_DEFAULT_REGION`, `S3_ENDPOINT → AWS_ENDPOINT_URL`) and runs the
AWS CLI via the `amazon/aws-cli:${AWS_CLI_VERSION}` image, where `AWS_CLI_VERSION`
is a GitHub **variable** (`vars.AWS_CLI_VERSION`, currently `2.37.11`) so the
version is pinned in one place. Addressing style is pinned to **path**
via `scripts/aws-cli-config` (mounted as `AWS_CONFIG_FILE`), because the `auto`
default would try virtual-host style (`bucket.nas`) for the DNS-compatible bucket
against the hostname endpoint.

### Release flow

```
push release tag (or manual workflow_dispatch on tag) — .github/workflows/build-electron.yml
  ├─ compare with preceding release tag; skip app work when major.minor is unchanged (tag push only; workflow_dispatch always builds)
  ├─ docker build --build-arg UPDATE_URL=...        # bakes app-update.yml → S3
  ├─ aws s3 cp binaries → S3 root                    # inert (no latest.yml yet)
  ├─ aws s3 cp manifests → S3 _staging/<version>/    # staged
  ├─ scripts/prune-s3-releases.sh <bucket> 3         # keep newest 3 + live
  └─ ncipollo draft GitHub release, no artifacts     # the manual promotion gate

release: published — .github/workflows/publish-electron.yml
  └─ aws s3 cp _staging/<version>/{latest.yml,latest-linux.yml,ota-*.json} → S3 root   # GO LIVE
```

The gate is the draft GitHub release: S3 binaries exist at build time but the
update only goes live when the manifests are promoted to the S3 root on publish.
The draft itself carries no files — installers, APKs and blockmaps are only on
S3, and the download page and `/api/releases/latest` link straight to
`UPDATE_URL`.

The app build runs when the major or minor version changes from the preceding
reachable release tag (for example, `3.11.2` → `3.12.0`). Patch tags in the
same series skip both native artifacts and OTA bundles, S3 staging, and draft
release creation; their frontend changes reach installed apps with the next
major/minor app build. If there is no preceding release tag, build rather than
skip. The production deploy still runs for every tag.

Both `docker build` steps reuse the runner's local BuildKit cache;
`docs/notes/build-cache-prewarm.md` covers the nightly prewarm that keeps the
desktop image at ~3 minutes instead of ~44.

Binary uploads must pass `--content-type` and `--content-disposition attachment`:
aws-cli guesses the type from the extension and knows neither `.apk` nor `.AppImage`.
Without a type (Garage also sends `nosniff`), mobile Chrome renders the file as text
instead of downloading it.

The AppImage is stored as `Orbital-<version>.AppImage` but its `Content-Disposition`
saves it as `Orbital.AppImage`. electron-updater renames an AppImage on update only
when its name contains a version; without one it replaces the file in place, so
shortcuts keep working and AppImageLauncher (which knows apps by path) doesn't ask to
integrate it again. The object key must keep the version: a build uploads before the
release is published, and a fixed key would overwrite the live file and break its
checksum. Users who downloaded a versioned AppImage keep that behaviour until they
download it again.

## OTA frontend (over-the-air renderer updates)

Most releases only change the frontend. The desktop and Android apps download
newer frontend bundles from this feed and switch to them without a reinstall.
The installer/APK update runs only when the **shell** changed.

- **Shell API version**: `shell-api.json` (`electron`, `android`). It is baked into
  the Electron main process (`__SHELL_API__`) and the APK (`BuildConfig.SHELL_API`).
  Each bundle's manifest records the shell API it was built for. Bump rules are in
  `AGENTS.md`; `make lint` runs `scripts/check-shell-api.sh`.
- **Build**: `scripts/ota-manifest.mjs` runs in `docker/Dockerfile.electron` and
  `docker/Dockerfile.android`. It writes `ota-<platform>.json`
  (`version`, `shell_api`, `backend_url`, `files[{path, sha256, size}]`) and
  copies each file to `ota/<platform>/files/<sha256>`. The blobs are
  content-addressed, so a client downloads only the files that changed.
- **CI**: `build-electron.yml` syncs `ota/` to the bucket (inert until promoted)
  and stages both manifests in `_staging/<version>/`. `publish-electron.yml`
  promotes them together with `latest.yml`, so the same draft-release gate applies.
- **Client decision** for the newest manifest:
  - Version not newer: nothing.
  - `shell_api` higher than the client's: native update (Electron: electron-updater
    and `UpdateOverlay`; Android: the APK prompt).
  - Same `shell_api`: download, verify every sha256, stage.
  - Lower `shell_api`, a different `backend_url`, or a bundle that failed to boot
    before: ignore it.
  - Dev builds (`dev-unknown`) never update over the air.
- **Staging is the only path that may retry; only an unreadable feed goes native**:
  - Staging and bundle cleanup share one lock (`createLock` in `otaPlan.ts`).
    `removeUnusedBundles` used to run fire-and-forget from `confirmBoot`, which
    lands right after the renderer mounts — deleting `bundles/<version>.tmp` in
    the middle of a stage. Every file written after that failed with ENOENT, the
    check reported a failure, and `checkForUpdates` escalated to a full installer
    download (3.4.0 → 3.5.0 shipped exactly that way). Cleanup now takes the lock
    and never touches the version being staged or its `.tmp`.
  - A stage that still fails returns `"staging-failed"`: one retry after 60 s,
    then the regular poll. **It never starts the installer download.** Only
    `"native"` (newer shell) and `"unreachable"` (no feed, manifest 4xx/5xx, or an
    invalid manifest) reach electron-updater.
  - Each blob is retried up to 3 times on transient errors (timeout, 5xx,
    connection reset, checksum mismatch) before the stage gives up.
- **Electron** (`electron/main/features/ota.ts`): checks the feed at startup and
  every 30 min. Bundles go to `userData/ota/bundles/<version>/` and are served by
  the `orbital://` protocol (same origin, so IndexedDB is kept).
  `ORBITAL_OTA_URL=<feed root>` overrides the baked `UPDATE_URL` for local testing.
- **Android** (`OtaBundlePlugin.java`): the app learns the manifest URL from
  `GET /api/releases/latest` (`android_ota_manifest_url`). Bundles go to
  `files/ota/bundles/<version>/` and are served through Capacitor's
  `setServerBasePath`. Capacitor drops that path itself when a new APK is installed.
- **Applying**: automatic, with no prompt (`stores/ota.ts`): on desktop after 5 s
  without input, or right at page load when a bundle is already waiting; on both
  platforms as soon as the app is hidden, after 2 min without input, or on the next
  launch. Never when it would lose work (`services/reloadSafety.ts`). Details:
  `docs/LIFECYCLE.md`.
- **Rollback**: the web app calls `confirmBoot` on mount. A bundle that doesn't
  confirm within 30 s, crashes the renderer, or fails to load is marked bad, and
  the app goes back to the bundle inside the installer/APK.
- **Rollout**: clients get OTA only after one native update to a build that
  contains it.
- **Manual testing**: [`OTA_TEST_PLAN.md`](./OTA_TEST_PLAN.md).
- **Retention**: `prune-s3-releases.sh` leaves `ota/` alone. Blob GC by the hashes
  that retained manifests reference is a TODO.

## Old GitHub clients (assets are gone)

Clients built before 2.55.0 have `provider: github` baked in and only ever ask
GitHub: `/releases/latest`, then that release's `latest.yml`, then the assets
attached to the same release. Releases now carry no assets, so such a client
gets `ERR_UPDATER_CHANNEL_FILE_NOT_FOUND` on `latest.yml` and stays on the
version it already has; nothing crashes and the app keeps working.

That is accepted on purpose: the bridge release shipped on 2026-10-10, and
GitHub asset download counts on the asset-era releases were 1–3 each, so any
remaining straggler installs the current build from `/download` by hand.

Consequences:

- **Never delete the old releases that still carry assets** (2.55.x and later
  up to the last dual-published release). They are the only automatic migration
  path left for a pre-bridge client.
- Do not try to keep them alive by attaching only `latest.yml` /
  `latest-linux.yml`: the GitHub provider builds artifact URLs relative to the
  release tag, so a manifest without the binaries next to it fails anyway.

## Troubleshooting

- **AWS CLI addressing/region against Garage.** We pin `addressing_style = path`
  in `scripts/aws-cli-config` (there is no `AWS_S3_ADDRESSING_STYLE` env var; the
  setting is config-file only). If Garage still rejects requests, check that
  `AWS_DEFAULT_REGION` (`S3_REGION`) matches Garage's configured region.
- **`_staging/<version>/` accumulates.** Harmless; add an
  `aws s3 rm --recursive s3://<bucket>/_staging/<version>/` for the promoted
  version in `publish-electron.yml` if we want to keep the bucket tidy.
- **Empty `UPDATE_URL`.** If the secret is missing, CI passes
  `--build-arg UPDATE_URL=` (empty), overriding the Dockerfile default and
  producing a broken feed. Ensure the secret exists.
