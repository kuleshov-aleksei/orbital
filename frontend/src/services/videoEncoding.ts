import { VideoPresets } from "livekit-client"
import type { LocalVideoTrack, TrackPublishOptions, VideoResolution } from "livekit-client"
import type { ScreenShareQuality } from "@/types"
import { debugLog, debugWarn } from "@/utils/debug"

/**
 * Video encoder selection for screen share and camera.
 *
 * Screen share: hardware AV1 > hardware H.264 > VP8 (software fallback), one
 * layer, bitrate scaled to the capture. AV1 publishes with an H.264 backup
 * codec so viewers that can't decode AV1 still get a picture.
 *
 * Camera: hardware H.264 > VP8, simulcast. No AV1/VP9 there: LiveKit sends
 * them as spatial SVC, which hardware encoders rarely support.
 *
 * Desktop Linux always uses VP8: Chromium's VA-API encode is broken there
 * (AV1 crashes the GPU process, H.264 keyframes put the IDR before SPS/PPS so
 * SFU viewers get a black screen, encoder re-inits hang the VCN ring).
 * Details and the probe to re-test: docs/gpu-screensharing/NOTES.md.
 *
 * The SFU must have these codecs in `enabled_codecs` (livekit/livekit.yaml).
 */

export type ScreenShareCodec = "av1" | "h264" | "vp8"

type HardwareCodec = Exclude<ScreenShareCodec, "vp8">

export interface ScreenShareTarget {
  width: number
  height: number
  frameRate: number
}

export const SCREEN_SHARE_MAX_BITRATE_BPS = 20_000_000

const PROBE_TIMEOUT_MS = 1000
const VERIFY_DELAY_MS = 5000
const FALLBACK_WIDTH = 1920
const FALLBACK_HEIGHT = 1080

const HARDWARE_CODEC_ORDER: readonly HardwareCodec[] = ["av1", "h264"]

const SENDER_MIME: Record<HardwareCodec, string> = {
  av1: "video/av1",
  h264: "video/h264",
}

const PROBE_CONTENT_TYPES: Record<HardwareCodec, readonly string[]> = {
  av1: ["video/AV1"],
  h264: ["640028", "4d0028", "42e028"].map(
    (profileLevelId) =>
      `video/H264;level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=${profileLevelId}`,
  ),
}

// Hardware encoders often lack temporal SVC; asking for it silently drops
// Chromium to the software encoder. Keep AV1 single-layer.
const AV1_SCALABILITY_MODE = "L1T1"

const BITS_PER_PIXEL: Record<ScreenShareQuality, number> = {
  adaptive: 0.1,
  fullhd60: 0.1,
  // Low fps, but every frame must keep text sharp.
  text: 0.3,
}

const MIN_BITRATE_BPS: Record<ScreenShareQuality, number> = {
  adaptive: 2_000_000,
  fullhd60: 2_000_000,
  text: 1_000_000,
}

const CODEC_EFFICIENCY: Record<ScreenShareCodec, number> = {
  av1: 0.7,
  h264: 1,
  vp8: 1,
}

const DEGRADATION_PREFERENCE: Record<ScreenShareQuality, RTCDegradationPreference> = {
  adaptive: "maintain-framerate",
  fullhd60: "balanced",
  text: "maintain-resolution",
}

const probeCache = new Map<string, Promise<boolean>>()
const softwareObserved = new Set<ScreenShareCodec>()

/** Bitrate cap from pixels × fps × bits-per-pixel, clamped to [mode floor, 20 Mbps]. */
export function screenShareBitrate(
  target: ScreenShareTarget,
  mode: ScreenShareQuality,
  codec: ScreenShareCodec,
): number {
  const raw =
    target.width * target.height * target.frameRate * BITS_PER_PIXEL[mode] * CODEC_EFFICIENCY[codec]
  return Math.round(Math.min(SCREEN_SHARE_MAX_BITRATE_BPS, Math.max(MIN_BITRATE_BPS[mode], raw)))
}

/** Encode size from the captured track; fps is capped at the mode's target. */
export function resolveScreenShareTarget(
  track: MediaStreamTrack,
  maxFrameRate: number,
): ScreenShareTarget {
  const settings = track.getSettings()
  const hasSize = (settings.width ?? 0) > 0 && (settings.height ?? 0) > 0
  const frameRate =
    settings.frameRate && settings.frameRate > 0
      ? Math.min(settings.frameRate, maxFrameRate)
      : maxFrameRate
  return {
    width: hasSize ? settings.width! : FALLBACK_WIDTH,
    height: hasSize ? settings.height! : FALLBACK_HEIGHT,
    frameRate,
  }
}

function withDeadline<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms)
  })
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer))
}

function isFirefox(): boolean {
  return typeof navigator !== "undefined" && /firefox/i.test(navigator.userAgent ?? "")
}

/**
 * Desktop Linux (Electron or a browser): hardware encode would go through
 * VA-API, which is broken (docs/gpu-screensharing/NOTES.md).
 */
function isLinuxDesktop(): boolean {
  const ua = typeof navigator !== "undefined" ? (navigator.userAgent ?? "") : ""
  return /linux/i.test(ua) && !/android/i.test(ua)
}

function senderSupports(codec: HardwareCodec): boolean {
  try {
    const capabilities = globalThis.RTCRtpSender?.getCapabilities?.("video")
    return (
      capabilities?.codecs.some((c) => c.mimeType.toLowerCase() === SENDER_MIME[codec]) ?? false
    )
  } catch {
    return false
  }
}

async function probeContentType(
  mediaCapabilities: MediaCapabilities,
  codec: HardwareCodec,
  contentType: string,
  target: ScreenShareTarget,
): Promise<boolean> {
  try {
    const info = await mediaCapabilities.encodingInfo({
      type: "webrtc",
      video: {
        contentType,
        width: target.width,
        height: target.height,
        framerate: target.frameRate,
        bitrate: screenShareBitrate(target, "fullhd60", codec),
        ...(codec === "av1" ? { scalabilityMode: AV1_SCALABILITY_MODE } : {}),
      },
    } as MediaEncodingConfiguration)
    return info.supported && info.powerEfficient
  } catch {
    return false
  }
}

/** True when WebRTC can encode `codec` on a power-efficient (hardware) encoder. */
export function probeHardwareEncode(
  codec: HardwareCodec,
  target: ScreenShareTarget,
): Promise<boolean> {
  const key = `${codec}:${target.width}x${target.height}@${target.frameRate}`
  let probe = probeCache.get(key)
  if (!probe) {
    probe = (async () => {
      if (!senderSupports(codec)) return false
      const mediaCapabilities = globalThis.navigator?.mediaCapabilities
      if (!mediaCapabilities?.encodingInfo) return false
      const results = await Promise.all(
        PROBE_CONTENT_TYPES[codec].map((contentType) =>
          probeContentType(mediaCapabilities, codec, contentType, target),
        ),
      )
      return results.some(Boolean)
    })()
    probeCache.set(key, probe)
  }
  // Only the answer is cached; a slow probe falls back to software this time
  // and can still answer the next share.
  return withDeadline(probe, PROBE_TIMEOUT_MS, false)
}

/** Best hardware codec for this capture, or VP8 when none is available. */
export async function pickScreenShareCodec(target: ScreenShareTarget): Promise<ScreenShareCodec> {
  if (isFirefox() || isLinuxDesktop()) return "vp8"
  const candidates = HARDWARE_CODEC_ORDER.filter((codec) => !softwareObserved.has(codec))
  const hardware = await Promise.all(candidates.map((codec) => probeHardwareEncode(codec, target)))
  return candidates.find((_, index) => hardware[index]) ?? "vp8"
}

/** Codec, single-layer encoding, bitrate cap and degradation preference for a screen share. */
export function buildScreenSharePublishOptions(
  target: ScreenShareTarget,
  mode: ScreenShareQuality,
  codec: ScreenShareCodec,
  maxFrameRate: number,
): TrackPublishOptions {
  const options: TrackPublishOptions = {
    videoCodec: codec,
    simulcast: false,
    screenShareEncoding: {
      maxBitrate: screenShareBitrate(target, mode, codec),
      maxFramerate: maxFrameRate,
      priority: "high",
    },
    degradationPreference: DEGRADATION_PREFERENCE[mode],
    backupCodec: false,
  }
  if (codec === "av1") {
    options.scalabilityMode = AV1_SCALABILITY_MODE
    options.backupCodec = {
      codec: "h264",
      encoding: {
        maxBitrate: screenShareBitrate(target, mode, "h264"),
        maxFramerate: maxFrameRate,
        priority: "high",
      },
    }
  }
  return options
}

export type CameraCodec = Extract<ScreenShareCodec, "h264" | "vp8">

export interface CameraOptions {
  resolution: VideoResolution
  publishOptions: TrackPublishOptions
}

/** Hardware H.264 for the camera, or VP8 when there is no hardware encoder. */
export async function pickCameraCodec(target: ScreenShareTarget): Promise<CameraCodec> {
  if (isFirefox() || isLinuxDesktop() || softwareObserved.has("h264")) return "vp8"
  return (await probeHardwareEncode("h264", target)) ? "h264" : "vp8"
}

/**
 * Capture size and simulcast layers for the camera. The lowest layer is 360p
 * (no 180p). Without a hardware encoder the capture drops to 720p so a phone
 * runs two small software encoders instead of three from 1080p.
 */
export function buildCameraOptions(codec: CameraCodec): CameraOptions {
  const hardware = codec === "h264"
  const top = hardware ? VideoPresets.h1080 : VideoPresets.h720
  return {
    resolution: top.resolution,
    publishOptions: {
      videoCodec: codec,
      simulcast: true,
      videoSimulcastLayers: hardware ? [VideoPresets.h360, VideoPresets.h720] : [VideoPresets.h360],
      videoEncoding: top.encoding,
      backupCodec: false,
    },
  }
}

interface OutboundVideoStats {
  encoderImplementation?: string
  powerEfficientEncoder?: boolean
  qualityLimitationReason?: string
  codecId?: string
}

function codecFromMime(mimeType: string | undefined): ScreenShareCodec | undefined {
  const codec = mimeType?.toLowerCase().replace("video/", "")
  return codec === "av1" || codec === "h264" || codec === "vp8" ? codec : undefined
}

/**
 * Reads the sender stats once the encoder has settled and logs which encoder
 * runs and what limits it. A hardware codec that turned out to be
 * software-encoded is skipped for the rest of the session (screen share and
 * camera), so the next start picks the next codec.
 */
export interface EncoderCheckResult {
  /** Codec the sender is actually using. */
  active: ScreenShareCodec
  /** True when `active` is a hardware codec that turned out to run in software. */
  softwareFallback: boolean
}

export function verifyHardwareEncoder(
  track: LocalVideoTrack,
  requested: ScreenShareCodec,
  options: { label?: string; delayMs?: number } = {},
): Promise<EncoderCheckResult | null> {
  const label = options.label ?? "ScreenShare"
  return new Promise((resolve) => {
    setTimeout(() => {
      void checkEncoder(track, requested, label).then(resolve)
    }, options.delayMs ?? VERIFY_DELAY_MS)
  })
}

async function checkEncoder(
  track: LocalVideoTrack,
  requested: ScreenShareCodec,
  label: string,
): Promise<EncoderCheckResult | null> {
  try {
    if (track.mediaStreamTrack?.readyState !== "live") return null
    const sender = track.sender
    if (!sender) return null
    const report = await sender.getStats()
    let outbound: OutboundVideoStats | undefined
    report.forEach((stat: { type?: string; kind?: string } & OutboundVideoStats) => {
      if (!outbound && stat.type === "outbound-rtp" && stat.kind === "video") outbound = stat
    })
    if (!outbound) return null
    const codecStat = outbound.codecId
      ? (report.get(outbound.codecId) as { mimeType?: string } | undefined)
      : undefined
    const active = codecFromMime(codecStat?.mimeType) ?? requested
    debugLog(
      `[${label}] Encoder: requested=${requested} active=${active} implementation=${outbound.encoderImplementation ?? "unknown"} powerEfficient=${outbound.powerEfficientEncoder ?? "unknown"} limitedBy=${outbound.qualityLimitationReason ?? "unknown"}`,
    )
    const softwareFallback = outbound.powerEfficientEncoder === false && active !== "vp8"
    if (softwareFallback) {
      softwareObserved.add(active)
      debugWarn(
        `[${label}] ${active} is software-encoded on this device; next start will use another codec`,
      )
    }
    return { active, softwareFallback }
  } catch (e) {
    debugWarn(`[${label}] Encoder check failed: ${(e as Error).message}`)
    return null
  }
}

/** Test hook: forget cached probes and observed software encoders. */
export function resetVideoEncodingState(): void {
  probeCache.clear()
  softwareObserved.clear()
}
