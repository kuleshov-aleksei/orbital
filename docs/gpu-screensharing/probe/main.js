// Standalone WebRTC encode probe (dev tool, not shipped; see ../NOTES.md).
// Run through run.sh. Encodes an animated canvas over a local
// RTCPeerConnection pair and prints one "RESULT {json}" line: encoder
// implementation, power efficiency, fps, GPU feature status, keyframe NAL
// order and any child process crash.
//
// Env:
//   CODEC=h264|av1|vp8|vp9  WIDTH HEIGHT FPS BITRATE DURATION (s)
//   SVC=L1T1  HINT=motion|detail|text  DEGRADE=maintain-resolution|...
//   H264_PROFILE=42e01f (filters codec capabilities by profile-level-id)
//   MUNGE=0 lets bandwidth estimation ramp up (default pins the bitrate)
//   RESIZES=6:1600x900,12:1920x1080 resizes the source at those seconds
//   INSPECT=1 records the NAL unit types of each H.264 keyframe
//   BASE_FEATURES=0 drops AcceleratedVideoEncoder,WebRtcAV1HWEncode
//   EXTRA_FEATURES / DISABLE_FEATURES (comma lists)
//   EXTRA_SWITCHES=name,name=value (comma list)
const { app, BrowserWindow } = require("electron")
const path = require("path")

const env = process.env
const cfg = {
  codec: env.CODEC || "h264",
  width: Number(env.WIDTH || 1920),
  height: Number(env.HEIGHT || 1080),
  fps: Number(env.FPS || 30),
  bitrate: Number(env.BITRATE || 8_000_000),
  duration: Number(env.DURATION || 8),
  svc: env.SVC || "",
  hint: env.HINT || "",
  degrade: env.DEGRADE || "",
  h264Profile: env.H264_PROFILE || "",
  munge: env.MUNGE !== "0",
  resizes: env.RESIZES || "",
  inspect: env.INSPECT === "1",
}

const list = (v) => (v || "").split(",").map((s) => s.trim()).filter(Boolean)
const features = [
  ...(env.BASE_FEATURES === "0" ? [] : ["AcceleratedVideoEncoder", "WebRtcAV1HWEncode"]),
  ...list(env.EXTRA_FEATURES),
]
if (features.length) app.commandLine.appendSwitch("enable-features", features.join(","))
if (env.DISABLE_FEATURES) app.commandLine.appendSwitch("disable-features", env.DISABLE_FEATURES)
for (const s of list(env.EXTRA_SWITCHES)) {
  const i = s.indexOf("=")
  if (i < 0) app.commandLine.appendSwitch(s)
  else app.commandLine.appendSwitch(s.slice(0, i), s.slice(i + 1))
}
app.commandLine.appendSwitch("use-fake-device-for-media-stream")
app.commandLine.appendSwitch("use-fake-ui-for-media-stream")
// enable-logging / vmodule come from run.sh on the real command line, so the
// GPU process inherits them.

const result = { cfg, switches: { features, extra: list(env.EXTRA_SWITCHES) }, gone: [] }
let printed = false
function finish(extra) {
  if (printed) return
  printed = true
  Object.assign(result, extra)
  process.stdout.write("RESULT " + JSON.stringify(result) + "\n")
  setTimeout(() => app.exit(0), 200)
}

app.on("child-process-gone", (_e, d) => {
  result.gone.push({ type: d.type, reason: d.reason, exitCode: d.exitCode, t: Date.now() })
})
app.on("render-process-gone", (_e, _wc, d) => {
  result.gone.push({ type: "renderer", reason: d.reason, exitCode: d.exitCode })
  finish({ error: "renderer gone" })
})

let gpuInfoSeen = false
app.on("gpu-info-update", () => {
  gpuInfoSeen = true
})

app.whenReady().then(async () => {
  const hardTimeout = setTimeout(() => finish({ error: "timeout" }), (cfg.duration + 20) * 1000)
  const win = new BrowserWindow({
    show: false,
    webPreferences: { backgroundThrottling: false },
  })
  await win.loadFile(path.join(__dirname, "page.html"))
  // GPU feature status is a placeholder until the GPU process reports in.
  for (let i = 0; i < 30 && !gpuInfoSeen; i++) await new Promise((r) => setTimeout(r, 100))
  result.videoEncode = app.getGPUFeatureStatus().video_encode
  try {
    const out = await win.webContents.executeJavaScript(`runTest(${JSON.stringify(cfg)})`)
    clearTimeout(hardTimeout)
    finish(out)
  } catch (e) {
    finish({ error: String(e && e.message ? e.message : e) })
  }
})
