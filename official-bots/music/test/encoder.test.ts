import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { FFMPEG_ENCODERS, ffmpegArgs, isFfmpegEncoder, lastLines, outputArgs, probe } from "../src/visual/encoder.ts"

const settings = { width: 1920, height: 1080, fps: 60, bitrate: 8_000_000, gop: 60 }
const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1]

for (const encoder of FFMPEG_ENCODERS) {
  test(`${encoder}: raw RGBA in, low-latency Annex-B H.264 out`, () => {
    const args = ffmpegArgs(encoder, settings)
    assert.equal(after(args, "-pix_fmt"), "rgba", "the input is raw RGBA")
    assert.equal(after(args, "-s"), "1920x1080")
    assert.equal(after(args, "-r"), "60")
    assert.equal(after(args, "-i"), "pipe:0")
    assert.equal(after(args, "-c:v"), encoder)
    assert.equal(after(args, "-b:v"), "8000000")
    assert.equal(after(args, "-maxrate"), "8000000")
    assert.equal(after(args, "-g"), "60")
    assert.match(after(args, "-force_key_frames") ?? "", /^expr:lt\(t,3\)/, "keyframes come often while a fresh stream starts")
    if (encoder === "h264_nvenc") assert.equal(after(args, "-forced-idr"), "1", "forced keyframes are IDRs")
    assert.equal(after(args, "-bf"), "0", "no B-frames: frames come out in the order they go in")
    assert.equal(after(args, "-profile:v"), "baseline")
    assert.equal(after(args, "-bsf:v"), "h264_metadata=aud=insert", "the splitter needs an AUD before every frame")
    assert.deepEqual(args.slice(-3), ["-f", "h264", "pipe:1"])
  })
}

test("baseline gets 4:2:0: libx264 and NVENC convert, rkmpp takes RGBA itself", () => {
  const outPixFmt = (e: (typeof FFMPEG_ENCODERS)[number]) => after(outputArgs(e, settings), "-pix_fmt")
  assert.equal(outPixFmt("libx264"), "yuv420p")
  assert.equal(outPixFmt("h264_nvenc"), "yuv420p")
  assert.equal(outputArgs("h264_rkmpp", settings).includes("-pix_fmt"), false)
})

test("output args end with the Annex-B pipe (probe swaps exactly those three)", () => {
  assert.deepEqual(outputArgs("libx264", settings).slice(-3), ["-f", "h264", "pipe:1"])
})

test("encoder names", () => {
  assert.ok(isFfmpegEncoder("h264_rkmpp"))
  assert.ok(isFfmpegEncoder("h264_nvenc"))
  assert.ok(isFfmpegEncoder("libx264"))
  assert.equal(isFfmpegEncoder("webrtc"), false)
  assert.equal(isFfmpegEncoder("h264_vaapi"), false)
})

test("probe reports a missing ffmpeg instead of throwing", async () => {
  const error = await probe("/nonexistent/ffmpeg", "libx264", settings)
  assert.match(error ?? "", /ENOENT/)
})

test("lastLines keeps ffmpeg's first error line (the cause) and its last", () => {
  assert.equal(lastLines("Cannot load libcuda.so.1\nb\nc\nCould not open encoder\n"), "Cannot load libcuda.so.1 | … | Could not open encoder")
  assert.equal(lastLines("only\n"), "only")
  assert.equal(lastLines("a\n\nb"), "a | b")
})

test("the bindings are the exact version rtc-node loads (one native module)", () => {
  const require = createRequire(import.meta.url)
  const rtcNodePkg = join(dirname(require.resolve("@livekit/rtc-node")), "..", "package.json")
  const wanted = JSON.parse(readFileSync(rtcNodePkg, "utf8")).dependencies["@livekit/rtc-ffi-bindings"]
  const ours = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).dependencies["@livekit/rtc-ffi-bindings"]
  const installed = JSON.parse(readFileSync(require.resolve("@livekit/rtc-ffi-bindings/package.json"), "utf8")).version
  assert.equal(ours, wanted, "package.json must pin @livekit/rtc-ffi-bindings to rtc-node's dependency")
  assert.equal(installed, wanted)
})
