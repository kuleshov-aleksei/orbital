# Music bot in Rust: full port

## Context

The Node music bot can't hold 1080p30 on the Orange Pi (~48 ms per frame against 33 ms). The GPU spike tested the replacement, handwritten shaders on the Mali GPU plus `h264_rkmpp`, and **passed on the Pi**:

| 1080p run | Encoded | Dropped | CPU (program + ffmpeg) | Handed over to encoded, p95 |
|---|---|---|---|---|
| 30 fps | 30.0 fps | 0 | 20 + 6 = 26 % of a core | 7.7 ms |
| 60 fps | 60.0 fps | 0 | 34 + 10 = 44 % of a core | 6.8 ms |

Drawing and copying out a frame, unpaced, takes 4.6 ms (p95), down from 17.3 ms. So the whole bot now moves to Rust, and the Node bot goes away.

**Status (2026-12-22):** steps 0 to 4 are done. Step 1 passed on the Pi (below); steps 2 to 4 pass in the sandbox, with software drawing and libx264. Next is step 5, the trial on the Pi: commands in [music-rs/README.md](../../official-bots/music-rs/README.md).

| Step 1 on the Pi, 1080p30 through LiveKit | |
|---|---|
| Received | 30.0 fps, p95 gap 46 ms, sound 100 % |
| Sent | 896 frames, 0 refused, 0 dropped |
| Drawn and read back | p50 10.3 / p95 13.6 / max 21.9 ms, of 33.3 ms available |
| Container, ffmpeg included | 34 % of one core, 76 MiB |

Still to look at on the Pi: a frame takes 10 ms to draw at a steady 30 fps against 4.6 ms flat out, probably the GPU lowering its clock. That is fine at 30 fps and tight at 60. And the listener saw one gap of 377 ms, probably the check itself saving its picture; it no longer does that while measuring.

**Decisions**
- Three new scenes: silk, lyrics stage, vinyl. Default 30 fps; 60 stays available through `VISUALIZER_FPS`.
- **ffmpeg stays a separate program.** You asked whether the bot then stays MIT: **yes**. The bot only runs ffmpeg and exchanges bytes over pipes, so our code isn't a derivative of it. jellyfin-ffmpeg is built as GPLv3; linking it would put the *combined program* under GPLv3 whenever we distribute it. The image contains both, so anyone publishing the image must meet the GPL for the ffmpeg part. That is already true of the Node image, and our workflows push no images. LiveKit's Rust SDK is Apache-2.0, which is fine in an MIT project. (My reading of the licences, not legal advice.)

## Crates: installed

In `official-bots/music-rs/Cargo.toml`: livekit 0.15, tokio, tokio-tungstenite, reqwest, serde, serde_json, futures-util and cosmic-text, next to the spike's glow, khronos-egl and png. `reqwest` and `tokio-tungstenite` are at the versions LiveKit uses (0.12, 0.29): newer ones brought a second TLS provider, and rustls panics on `wss://` when it can't choose. `reqwest` has no `query` feature, so query strings are built with its `Url` type.

`livekit` 0.15.0 is the release with pre-encoded video (`NativeVideoSource::new_encoded`, `VideoEncoderBackend::PreEncoded`); I checked the published crate. The FFT is ported by hand, as now.

## Shape

The spike folder becomes `official-bots/music-rs/` while both bots exist. The last step makes it `official-bots/music/`. The image, compose service, token and `VISUALIZER_*` settings keep their names.

| Rust module | Ported from (`music/src/`) | Notes |
|---|---|---|
| `orbital.rs` | `orbital.ts` | Gateway with dead-link check, backoff, fatal codes park the bot; REST with 429 retries and idempotency keys. Token never logged (the types have no `Debug`) |
| `nodelink.rs`, `lyrics.rs` | same names | Same limits and lyrics rules |
| `player.rs` | `player.ts` | One task; commands change a shared state it watches. The limit of 2 reopens resets after 30 s of good playback, so an hour-long mix isn't dropped at its third break |
| `music.rs` | `music.ts` | Same commands, texts, permissions checks, idle and alone timers |
| `voice.rs`, `viewers.rs` | `voice.ts`, `visual/viewers.ts` | Same join/leave ordering and reconnect rules. Audio: `NativeAudioSource`, 200 ms queue |
| `visual/analysis.rs` | `visual/analysis.ts` | Same FFT, bands and beat detection |
| `visual/{egl,render,readback,nv12,encode}.rs` | the spike | Plus the start-up keyframes, encoder probe and libx264 fallback from `encoder.ts` |
| `visual/text.rs` | new | cosmic-text shapes and rasterizes words into one glyph atlas; Montserrat and DejaVu as today |
| `visual/{show,scene,captions}.rs` + shaders | new designs | What is on, which scene, where the words go; shared blur and NV12 passes |
| `visual/visualizer.rs` | `visual/{visualizer,worker,feeder}.ts` | One drawing thread for the life of the bot; voice connections attach to it |

**Threads.** Tokio with 2 workers runs audio and network. One plain thread owns the GPU; the ffmpeg writer and reader are plain threads. Rendering can't delay audio, and a GPU or ffmpeg failure turns the visualizer off while the music plays on.

**Delay.** The spike held frames in a 3-frame ring (110 ms at 30 fps). The bot reads each frame back in the same tick: the GPU needs ~5 ms and the copy ~3 ms. The scene is then drawn for the moment it will be shown, using the audio already waiting in the 200 ms queue, so picture and sound line up.

**Rendering only while watched**, as today: paused until a viewer joins, and again 5 s after the last one leaves.

### Two behaviour changes
- **No GPU means no visualizer.** Drawing these shaders on the CPU would starve the audio, so on a software renderer the bot logs why and plays audio only. `VISUALIZER_SOFTWARE_GL=1` forces it for checks and development.
- `VISUALIZER_STYLE` takes `silk`, `stage` or `vinyl`; `waveform` still works and means `silk`. The `webrtc` (VP8) encoder option is removed.

### Container
- One image for all machines: Debian trixie, jellyfin-ffmpeg, fonts, plus Mesa's EGL/GLES. The build stage adds `clang-21` (from trixie-backports: trixie has 19, too old) and `libglib2.0-dev`, which LiveKit's crate needs; it also downloads LiveKit's prebuilt WebRTC from GitHub.
- `docker/docker-compose.music-rkmpp.yml` adds `/dev/mali0`, the libmali mount (`MUSIC_LIBMALI_DIR`, default `/usr/lib/aarch64-linux-gnu/libmali-x11`) and `LD_LIBRARY_PATH=/opt/libmali`, so Mali's libraries win over Mesa's. Limits go down once measured.
- `docker-compose.dev.nvenc.yml` adds the `graphics` capability, and `egl.rs` learns NVIDIA's device platform, so your dev machine draws on its GPU too.

## Steps

Each ends with something that runs. **Steps 1 and 5 need the Pi.**

0. **Rust in the sandbox setup** (first, and independent of the port):
   - `scripts/sandbox-setup.sh`: a "Rust" step after golangci-lint. If `~/.cargo/bin/cargo` is missing, it installs rustup without touching PATH (`--no-modify-path`, minimal profile, `RUST_VERSION`, default `stable`), then adds clippy and rustfmt. It links `rustup`, `cargo`, `rustc`, `cargo-clippy`, `cargo-fmt`, `rustfmt` and `clippy-driver` into `~/.local/bin`, adds `cargo` to the tool check, and adds the Rust hosts to the firewall check. New apt packages: `clang-22` and `libglib2.0-dev` (LiveKit's crate), and Mesa's `libegl1 libgles2 libgbm1 libegl-mesa0 libgl1-mesa-dri` (drawing without a GPU).
   - `docs/DEVELOPMENT.md`, "Docker sandbox (sbx)": an allow rule for `sh.rustup.rs`, `static.rust-lang.org`, `index.crates.io`, `static.crates.io` and `crates.io`, with a note that LiveKit's prebuilt WebRTC comes from GitHub (`github.com`, `release-assets.githubusercontent.com`). Also the list of what the script installs and links.
   - Check: `bash -n`, then run the script here twice (it is idempotent and your toolchain is already in place), and confirm `cargo` is found.
1. **LiveKit proof.** Smallest program that joins a room and publishes a tone and the silk scene as pre-encoded H.264. This settles the biggest unknowns first: the crate building on arm64, the single image with Mali, and how long a build takes on the Pi (the deploy runner builds there). If it fails, we stop before porting the rest.
2. **Audio bot.** `orbital`, `nodelink`, `lyrics`, `player`, `music`, `voice`, with the Node tests ported.
3. **Visualizer.** Analysis, watching logic, silk on real audio, fallbacks, the 5 s stats line.
4. **Text and the two lyrics scenes.** Word-by-word highlighting, titles, progress; song-to-song choice as today.
5. **Trial on the Pi**, swapped in for the Node bot with the same token (never both at once), rollback by image tag.
6. **Swap.** Delete the Node bot (git keeps it), rename the folder, and update what refers to it.

What step 6 touches: `Makefile` (Rust in `lint` and `test-official-bots`, with the native `cargo`; `music-check`, `visual-check`), `scripts/music-check.sh`, `.github/workflows/pr-tests.yml` (a Rust job replaces the Node one) and `deploy.yml`, all compose files, `.env.example`, `official-bots/README.md` and `music/README.md`, `docs/DEPLOYMENT.md`, `docs/DEVELOPMENT.md`, `docs/specs/AUDIO_BOTS.md`, `AGENTS.md`. `VISUAL_GPU_SPIKE.md` shrinks to its results. The bot sends nothing new anywhere, so its privacy policy stays as it is.

## Verification

- **Unit tests**, no network: every Node test file gets a Rust counterpart, using fakes like `test/fakes.ts` and a fake ffmpeg. I run `cargo clippy -D warnings` and `cargo test` natively while working; the image build runs both again as the release gate.
- **Pictures:** `--png` for each scene (title, mid-line, long line, Cyrillic, silence, loud) on Mesa, viewed. Drawn natively, without Docker.
- **Live, in the sandbox:** `make music-check` (pacing, pause, resume, skip, leave) and `make visual-check` (no frames before "watching", first picture time, frame rate, H.264, stop after leave) against the dev LiveKit. Their scripts are rewritten as a Rust check program. The sandbox has no GPU, so video runs at a small size here.
- **Bench mode in the bot** (`music bench`): the spike's report per scene, to run on the Pi.
- **On the Pi, every scene at 1080p30 while someone watches:** ≥ 99 % of 30 fps, none dropped, whole container ≤ 1 core, and an hour of music without a dropout.
- `make lint`, `make test-official-bots`, then the retro.

## Risks

| Risk | Handling |
|---|---|
| LiveKit's native part won't build or run on the Pi | Step 1, before anything else is ported |
| Mesa and Mali libraries clash in one image | Step 1 checks it; fallback is a separate Pi image target, as in the spike |
| Slow builds on the Pi | Measured in step 1; dependencies are built in their own cached layer |
| Rust fonts differ from Skia's | Only wrapping and spacing are ours; checked by eye |
