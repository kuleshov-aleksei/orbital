# GPU (hardware) video encoding for screen share and camera

Status (December 2026, Electron 45.6.1 / Chromium 140): **hardware encoding is used on Windows and Android, never on desktop Linux.** Linux publishes VP8 in software (libvpx). Chromium's VA-API encode path is broken in three separate ways on the machine we tested, listed below. Come back to this when a newer Electron ships a Chromium that fixes them; the probe in [`probe/`](probe/) re-checks all three in a few minutes.

## How Orbital picks a codec

Code: `frontend/src/services/videoEncoding.ts` (tests next to it).

- **Screen share:** hardware AV1, then hardware H.264, else VP8. It publishes one layer (no simulcast), with the bitrate scaled to capture size × fps (capped at 20 Mbps). AV1 carries an H.264 backup codec for viewers that can't decode AV1.
- **Camera:** hardware H.264 at 1080p with 360p/720p simulcast layers, else VP8 at 720p with a 360p layer.
- **"Hardware" means** `MediaCapabilities.encodingInfo({type: "webrtc"})` reports `powerEfficient` and `RTCRtpSender.getCapabilities` lists the codec. About 5 s after publishing, `verifyHardwareEncoder` reads the sender stats (`encoderImplementation`, `powerEfficientEncoder`). If a "hardware" codec actually ran in software, the next share skips it; nothing switches mid-share.
- **Always VP8:** Firefox and desktop Linux (user agent contains `Linux` but not `Android`).
- **Viewers** call `setVideoQuality(HIGH)` on screen shares (`useLiveKitEvents.ts`).
- **Shell (`electron/main/platform.ts`):** Windows enables `WebRtcAV1HWEncode` (H.264 via Media Foundation is on by default). Linux does **not** enable `AcceleratedVideoEncoder`, so Chromium reports `video_encode: disabled_software` and never touches VA-API for encoding.
- **SFU:** `enabled_codecs` in `livekit/livekit.yaml` must list `video/av1`, `video/h264` and `video/vp8`.

## Linux findings

Test machine: Acer Nitro, Manjaro, KDE Wayland, kernel 6.18, AMD Radeon 780M iGPU (Phoenix/Hawk Point, VCN 4, `/dev/dri/renderD128`), Mesa radeonsi 26.2.7. Its dGPU is an NVIDIA RTX 5060.

`vainfo` lists H.264 (CB/Main/High), HEVC and AV1 encode entrypoints. ffmpeg (`h264_vaapi`, `av1_vaapi`) encodes 1080p60 with both, so the driver itself works. All three problems below happen only inside Chromium.

### 1. AV1: the GPU process crashes on encoder init

- **Symptom:** the GPU process exits with `exit_code=136` (SIGFPE) right after WebRTC creates the AV1 encoder. `coredumpctl` has the cores.
- **Where:** faulting instruction `div %edi` with a zero divisor. The strings it references put it in `AV1VaapiVideoEncoderDelegate::Initialize` (`media/gpu/vaapi/av1_vaapi_video_encoder_delegate.cc`), next to "Could not get minimum segment size". The code rounds the frame size up to the driver's minimum AV1 segment block size and divides by it; Mesa reports 0.
- **Fix needed in:** Chromium (guard against 0), or Mesa (report a real value).
- **Probe case:** `av1`.
- **Side note:** `MediaCapabilities` reports AV1 as power-efficient on this machine, so a codec picker that trusts it selects AV1 and crashes.

### 2. H.264: keyframes are written in the wrong order (viewers see black)

- **Symptom:** the sharer's self view works, but every viewer behind the SFU sees a black screen.
- **Cause:** Chromium's VA-API keyframes contain NAL units in the order `[5, 7, 8]`: IDR slice, then SPS, then PPS. The H.264 spec requires SPS/PPS before the IDR slice. OpenH264 writes `[7, 8, 5]`, and ffmpeg's `h264_vaapi` on the same driver writes `[7, 8, 6, 5]`, so the bug is in Chromium's VA-API path (packed headers or how the coded buffer segments are assembled), not in Mesa.
- **Why that means black:**
  - LiveKit's SFU treats an H.264 packet as a keyframe when it carries an SPS, and starts forwarding to a subscriber from there. That is the end of the keyframe, so viewers never get a decodable IDR.
  - A direct peer-to-peer call half-works: the receiver drops the first keyframe, asks for another, and decodes it with the SPS/PPS it stored from the first. In the probe every keyframe shows up twice for that reason.
- **Probe case:** `inspect-hw` (`inspect-sw` is the reference).

### 3. H.264: re-creating the encoder hangs the video engine

- **What triggers it:** WebRTC re-creates the hardware encoder whenever the encode resolution changes. While bandwidth ramps up after a share starts, the quality scaler does exactly that: 1080p, 720p, 540p, 360p within milliseconds, then back up as bandwidth grows.
- **What happens, about 11 s in (3 out of 3 runs):**
  - The encoder stops producing frames.
  - Chromium logs `vaMapBuffer failed: internal encoding error`.
  - The kernel logs `amdgpu: ring vcn_unified_0 timeout` and resets the video engine's ring (`device wedged, but recovered through reset`). The desktop stays up.
  - The GPU process aborts (`exit_code=134`). WebRTC falls back to OpenH264 after about 10 s of frozen video.
- **What did not cause it:**
  - Hardware decoding: it still happened with `--disable-webrtc-hw-decoding`.
  - A fixed encode size: 720p and 1080p, 30 and 60 fps, ran for 25–40 s with no hang.
  - Source resizes with `degradationPreference: "maintain-resolution"`: 12 resizes in 30 s, no hang.
- **Probe cases:** `h264-ramp` and `h264-ramp60` (broken); `h264-ramp-keepres` and `h264-resize-storm` (worked).

### Other things learned

- **Below 360p Chromium never uses the hardware encoder.** It logs `Fallback to SW due to low resolution being less than 360p`, and WebRTC logs `[VESFW] Hardware encoder initialization failed … FALLBACK_SOFTWARE`. That is a policy, not an error.
- **The GPU blocklist does not disable encode on this machine.** `app.getGPUFeatureStatus().video_encode` is `enabled` with only `AcceleratedVideoEncoder`; `ignore-gpu-blocklist` is not needed. Without the feature it reads `disabled_software`.
- **`getGPUFeatureStatus()` returns placeholders** (`disabled_software`) until the first `gpu-info-update` event, about 200 ms after the first window. `getGPUInfo("complete")` resolves earlier and has no encode fields.
- **Chromium hides `encoderImplementation` / `powerEfficientEncoder`** in `getStats()` unless the page has an active capture (screen share or `getUserMedia`). The probe opens a fake camera for that.
- **NVIDIA (NVENC) is not reachable on Linux.** Chromium encodes WebRTC video on Linux only through VA-API, and NVIDIA has no VA-API encoder (`nvidia-vaapi-driver` is decode-only). Using NVENC would need a native publisher outside Chromium.
- **The warning `'--ozone-platform=wayland' is not compatible with Vulkan`** shows up on every run. It's unrelated.

## Re-testing after an Electron / Chromium / Mesa update

1. Update Electron in `electron/` (`pnpm install` there).
2. Run the probe on a Linux machine with an Intel or AMD GPU:
   ```sh
   bash docs/gpu-screensharing/probe/run.sh av1 inspect-hw h264-ramp h264-ramp60
   ```
   Add `TIMELINE=1` for per-second stats. Output goes to `${TMPDIR:-/tmp}/orbital-gpu-probe/<case>.{out,err}`. Watch `journalctl -k -f | grep vcn` in another terminal.
3. Hardware encoding on Linux can come back when:
   - `av1` finishes without `GONE … exitCode 136`, if AV1 is wanted (otherwise keep AV1 off on Linux);
   - `inspect-hw` keyframes read `nals=[7,8,5]` (SPS/PPS first);
   - `h264-ramp` and `h264-ramp60` keep a non-zero fps to the end with no `vcn_unified_0 timeout`. If only this one still fails, H.264 with `degradationPreference: "maintain-resolution"` for screen share is a workable middle ground; the camera should stay VP8 because its simulcast layers are rescaled and paused all the time.
4. Then:
   - add `AcceleratedVideoEncoder` (and `WebRtcAV1HWEncode` if AV1 passed) to the Linux `enable-features` in `electron/main/platform.ts`, and bump `shell-api.json`;
   - drop the `isLinuxDesktop()` checks in `videoEncoding.ts`;
   - test a real share through the SFU with a second client. A self view proves nothing (finding 2).
5. Without a rebuild, `make dev-electron` with an edited `platform.ts` is the quickest end-to-end check. Confirm in `chrome://webrtc-internals` (outbound-rtp `encoderImplementation`) on the sender and that a viewer gets a picture.

## Not covered

- **Windows hardware AV1** (`WebRtcAV1HWEncode`, NVENC/AMF/QSV) and Media Foundation H.264 were never checked with the probe, and not on a real share either. Check a real share with a viewer on a second machine before relying on them.
- **Intel iGPUs** (iHD driver) on Linux were not tested. Finding 1 depends on what the driver reports, but findings 2 and 3 are likely Chromium-side.
- **Bug reports** could go to the Chromium tracker (component Internals>Media>Video>Encoder), with the probe output for findings 1 and 2. None have been filed.
