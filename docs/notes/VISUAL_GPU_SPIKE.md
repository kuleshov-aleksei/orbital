# Music visualizer on the GPU: results

The first music bot (Node, drawing with Skia on the CPU) couldn't hold 1080p30 on the Orange Pi 5 Pro: about 48 ms per frame, against the 33 ms there are. So the whole bot was rewritten in Rust ([official-bots/music](../../official-bots/music/README.md)), drawing with handwritten shaders on the Mali GPU. It replaced the Node bot in December 2026.

## Measured on the Orange Pi (Dec 2026)

`live-check.sh bench`, 1920x1080 at 30 fps, encoding with `h264_rkmpp`:

| Scene | Frames | Drawn and read back, p95 | Drawn to encoded, p95 | CPU (bot + ffmpeg) |
|---|---|---|---|---|
| silk | 300 of 300, 0 late | 10.1 ms | 17.1 ms | 19 + 5 % of one core |
| stage | 300 of 300, 0 late | 12.3 ms | 17.2 ms | 20 + 6 % |
| vinyl | 300 of 300, 0 late | 9.4 ms | 16.4 ms | 20 + 5 % |

- **Through LiveKit** (`live-check.sh rkmpp`, 1080p30): 30.4 fps received, p95 gap 49 ms, longest 106 ms, sound 100 %, nothing refused or dropped; 36 % of one core and 77 MiB.
- **The real bot**, 720p30: a steady 30.0 fps with `late 0, busy 0`; 44 % of one core and 64 MiB.
- **Image build** on the Pi: 7 min 44 s the first time.
- **Not measured on the Pi yet:** `tunnel` ray marches a four-level Menger sponge at full resolution. The camera follows its central shaft. Benchmark on the target GPU before choosing a resolution, since each ray can take up to 80 steps in `tunnel.frag`.
- **Not measured with these scenes:** 60 fps. The first spike held 1080p60, with a simpler scene.

On the dev machine (RTX 5060, NVENC), 1080p30 draws in 1.8 ms (p95).

## What we learned

- **Mali without a display server** works through GBM on `/dev/dri/renderD128`, with Rockchip's libmali from the host mounted before the image's Mesa (`LD_LIBRARY_PATH`). NVIDIA needs EGL's device platform and the container's `graphics` capability.
- **Reading back is most of the work:** the shaders pack the frame to NV12 on the GPU, so 3.1 MB are copied out and piped to ffmpeg instead of 8.3 MB of RGBA.
- **A steady 30 fps draws slower than flat out** (10 ms against 4.6 ms per frame in the spike), probably because the GPU rests between frames.
- **LiveKit sends pre-encoded H.264** only when the track is published with the `PreEncoded` video encoder backend. Without it, it accepts every frame and sends none.
- **ffmpeg stays a separate program**, so the bot stays MIT.
