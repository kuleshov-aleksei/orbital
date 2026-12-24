# DeepFilterNet3 for the browser

`dfn3.wasm`: the DeepFilterNet3 noise suppression model from
[Rikorose/DeepFilterNet](https://github.com/Rikorose/DeepFilterNet) (MIT or Apache-2.0) behind a
plain C interface (`src/lib.rs`), without JavaScript glue. The frontend runs it in
`frontend/src/services/audio/dfn3.worklet.js`. Why we build it ourselves:
[ADR 0001](../../docs/adr/0001-build-deepfilternet3-ourselves.md).

## Rebuild

1. `make dfn3-build` (Docker, a few minutes). It writes `dist/`, runs `check.mjs`, and records the
   build id and hashes in `frontend/src/services/audio/dfn3Assets.json`. The frontend refuses files
   that don't match them.
2. Upload **before** deploying the frontend, with the update bucket's credentials in the
   environment (docs/notes/MIGRATION_TO_S3.md "Secrets"):

   ```bash
   AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=… AWS_DEFAULT_REGION=garage \
   AWS_ENDPOINT_URL=http://nas:30188 AWS_CLI_VERSION=2.37.11 \
   scripts/upload-noise-model.sh <bucket>
   ```

   Keep `dist/` until then: the upload must be the build whose hashes are committed. Old builds stay
   in the bucket, since older clients still ask for them.

To test a build before uploading, serve `dist/` with CORS headers under `/<build id>/` and start the
frontend with `VITE_DFN3_ASSETS_URL` pointing at the folder above it.

## Updating dependencies

By hand only: Renovate skips this folder (`ignorePaths` in `renovate.json`). It can't update
`Cargo.lock`, because `vendor/` exists only during the Docker build, and a merged bump would change
nothing until someone rebuilds and uploads the WASM.

1. Edit `Cargo.toml`, the `rust:` tag in `Dockerfile`, or the tract versions in the patch.
2. For crate changes, create the patched `vendor/DeepFilterNet` with the `git` commands from
   `Dockerfile`, then run `cargo update` here (`-p <crate>` for a single one) to refresh `Cargo.lock`.
   The Docker build uses `--locked` and fails if it is out of date.
3. Rebuild, listen to the result, and upload, as above.

## Settings

`src/lib.rs` keeps all filter stages running (thresholds −15/35/35 dB, as in upstream's command-line
tool). The library's defaults skip stages on frames that seem clean, which made voices crackle on good
microphones.

## What the patch changes

`libdf-tract-0.23.patch` moves upstream's `libDF` from the tract inference engine 0.21.4 to 0.23.12
(renamed calls only). 0.21.4 has no WASM SIMD kernels. The model file is upstream's, unchanged.

When the patch was made, its output was compared once with unpatched upstream code and matched
(difference 75.9 dB below the signal). `check.mjs` doesn't repeat that: it only checks that noise drops,
speech keeps its loudness, and nearly clean speech comes through undamaged. After changing tract or the patch, listen to the result too.

`check.mjs` also fails when a 10 ms frame takes more than 1.3 ms (95th percentile): the audio thread
has 2.67 ms per block, and slower devices need the headroom.
