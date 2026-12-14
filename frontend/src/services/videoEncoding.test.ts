import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LocalVideoTrack } from "livekit-client"

vi.mock("@/utils/debug", () => ({ debugLog: vi.fn(), debugWarn: vi.fn() }))

import {
  buildCameraOptions,
  buildScreenSharePublishOptions,
  pickCameraCodec,
  pickScreenShareCodec,
  resetVideoEncodingState,
  resolveScreenShareTarget,
  screenShareBitrate,
  SCREEN_SHARE_MAX_BITRATE_BPS,
  verifyHardwareEncoder,
} from "./videoEncoding"

const FHD60 = { width: 1920, height: 1080, frameRate: 60 }
const FHD30 = { width: 1920, height: 1080, frameRate: 30 }

type EncodingInfo = (config: MediaEncodingConfiguration) => Promise<{
  supported: boolean
  powerEfficient: boolean
}>

function stubBrowser(options: {
  senderCodecs?: string[]
  hardware?: string[]
  encodingInfo?: EncodingInfo
  userAgent?: string
}) {
  const senderCodecs = options.senderCodecs ?? ["video/VP8", "video/H264", "video/AV1"]
  const hardware = options.hardware ?? []
  vi.stubGlobal("RTCRtpSender", {
    getCapabilities: () => ({ codecs: senderCodecs.map((mimeType) => ({ mimeType })) }),
  })
  const encodingInfo: EncodingInfo =
    options.encodingInfo ??
    (async (config) => {
      const mime = config.video!.contentType.split(";")[0].toLowerCase()
      const hw = hardware.some((h) => h.toLowerCase() === mime)
      return { supported: true, powerEfficient: hw }
    })
  vi.stubGlobal("navigator", {
    userAgent: options.userAgent ?? "Mozilla/5.0 Chrome/140.0",
    mediaCapabilities: { encodingInfo },
  })
}

function fakeTrack(settings: MediaTrackSettings): MediaStreamTrack {
  return { getSettings: () => settings } as unknown as MediaStreamTrack
}

function fakeLocalVideoTrack(stats: Array<Record<string, unknown>>): LocalVideoTrack {
  const report = new Map(stats.map((s) => [s.id as string, s]))
  return {
    mediaStreamTrack: { readyState: "live" },
    sender: { getStats: async () => report },
  } as unknown as LocalVideoTrack
}

beforeEach(() => {
  resetVideoEncodingState()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("screenShareBitrate", () => {
  it("scales with pixels and fps", () => {
    expect(screenShareBitrate(FHD60, "fullhd60", "h264")).toBe(12_441_600)
    expect(screenShareBitrate(FHD30, "adaptive", "h264")).toBe(6_220_800)
    expect(screenShareBitrate({ ...FHD30, frameRate: 5 }, "text", "h264")).toBe(3_110_400)
  })

  it("gives AV1 a smaller budget for the same picture", () => {
    expect(screenShareBitrate(FHD60, "fullhd60", "av1")).toBe(8_709_120)
  })

  it("applies the per-mode floor", () => {
    expect(screenShareBitrate({ width: 640, height: 360, frameRate: 30 }, "adaptive", "h264")).toBe(
      2_000_000,
    )
    expect(screenShareBitrate({ width: 640, height: 360, frameRate: 5 }, "text", "h264")).toBe(
      1_000_000,
    )
  })

  it("never exceeds the ceiling", () => {
    expect(
      screenShareBitrate({ width: 3840, height: 2160, frameRate: 60 }, "fullhd60", "vp8"),
    ).toBe(SCREEN_SHARE_MAX_BITRATE_BPS)
  })
})

describe("resolveScreenShareTarget", () => {
  it("uses the captured size and caps fps at the mode target", () => {
    expect(
      resolveScreenShareTarget(fakeTrack({ width: 1280, height: 720, frameRate: 60 }), 30),
    ).toEqual({ width: 1280, height: 720, frameRate: 30 })
  })

  it("falls back to 1080p and the target fps when settings are missing", () => {
    expect(resolveScreenShareTarget(fakeTrack({}), 60)).toEqual(FHD60)
  })
})

describe("pickScreenShareCodec", () => {
  it("prefers hardware AV1", async () => {
    stubBrowser({ hardware: ["video/AV1", "video/H264"] })
    expect(await pickScreenShareCodec(FHD60)).toBe("av1")
  })

  it("uses hardware H.264 when AV1 has no hardware encoder", async () => {
    stubBrowser({ hardware: ["video/H264"] })
    expect(await pickScreenShareCodec(FHD60)).toBe("h264")
  })

  it("skips a codec WebRTC cannot send even if MediaCapabilities says hardware", async () => {
    stubBrowser({
      senderCodecs: ["video/VP8", "video/H264"],
      hardware: ["video/AV1", "video/H264"],
    })
    expect(await pickScreenShareCodec(FHD60)).toBe("h264")
  })

  it("falls back to VP8 without a hardware encoder", async () => {
    stubBrowser({ hardware: [] })
    expect(await pickScreenShareCodec(FHD60)).toBe("vp8")
  })

  it("uses VP8 on Firefox", async () => {
    stubBrowser({ hardware: ["video/AV1", "video/H264"], userAgent: "Mozilla/5.0 Firefox/140.0" })
    expect(await pickScreenShareCodec(FHD60)).toBe("vp8")
  })

  it("falls back to VP8 when the probe hangs", async () => {
    vi.useFakeTimers()
    stubBrowser({ encodingInfo: () => new Promise(() => {}) })
    const pick = pickScreenShareCodec(FHD60)
    await vi.advanceTimersByTimeAsync(1000)
    expect(await pick).toBe("vp8")
  })

  it("skips a codec observed running on a software encoder", async () => {
    stubBrowser({ hardware: ["video/AV1", "video/H264"] })
    const result = await verifyHardwareEncoder(
      fakeLocalVideoTrack([
        {
          id: "out",
          type: "outbound-rtp",
          kind: "video",
          codecId: "c1",
          encoderImplementation: "libaom",
          powerEfficientEncoder: false,
        },
        { id: "c1", type: "codec", mimeType: "video/AV1" },
      ]),
      "av1",
      { delayMs: 0 },
    )
    expect(result).toEqual({ active: "av1", softwareFallback: true })
    expect(await pickScreenShareCodec(FHD60)).toBe("h264")
  })

  it("keeps a codec that runs on a hardware encoder", async () => {
    stubBrowser({ hardware: ["video/AV1"] })
    const result = await verifyHardwareEncoder(
      fakeLocalVideoTrack([
        {
          id: "out",
          type: "outbound-rtp",
          kind: "video",
          codecId: "c1",
          encoderImplementation: "MediaFoundationVideoEncodeAccelerator",
          powerEfficientEncoder: true,
        },
        { id: "c1", type: "codec", mimeType: "video/AV1" },
      ]),
      "av1",
      { delayMs: 0 },
    )
    expect(result).toEqual({ active: "av1", softwareFallback: false })
    expect(await pickScreenShareCodec(FHD60)).toBe("av1")
  })
})

const LINUX_ELECTRON_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) orbital/3.14.0 Chrome/140.0.7339.249 Electron/45.6.1 Safari/537.36"
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36"

describe("buildScreenSharePublishOptions", () => {
  beforeEach(() => stubBrowser({}))

  it("publishes a single high-priority layer", () => {
    const options = buildScreenSharePublishOptions(FHD60, "fullhd60", "h264", 60)
    expect(options).toMatchObject({
      videoCodec: "h264",
      simulcast: false,
      backupCodec: false,
      degradationPreference: "balanced",
      screenShareEncoding: { maxBitrate: 12_441_600, maxFramerate: 60, priority: "high" },
    })
    expect(options.scalabilityMode).toBeUndefined()
  })

  it("gives AV1 one spatial/temporal layer and an H.264 backup at the H.264 budget", () => {
    const options = buildScreenSharePublishOptions(FHD30, "adaptive", "av1", 30)
    expect(options).toMatchObject({
      videoCodec: "av1",
      scalabilityMode: "L1T1",
      degradationPreference: "maintain-framerate",
      backupCodec: {
        codec: "h264",
        encoding: { maxBitrate: 6_220_800, maxFramerate: 30, priority: "high" },
      },
    })
  })

  it("keeps resolution for text", () => {
    const options = buildScreenSharePublishOptions({ ...FHD30, frameRate: 5 }, "text", "vp8", 5)
    expect(options.degradationPreference).toBe("maintain-resolution")
  })
})

describe("pickCameraCodec", () => {
  it("uses hardware H.264 even when AV1 is hardware too", async () => {
    stubBrowser({ hardware: ["video/AV1", "video/H264"] })
    expect(await pickCameraCodec(FHD30)).toBe("h264")
  })

  it("falls back to VP8 without hardware H.264", async () => {
    stubBrowser({ hardware: ["video/AV1"] })
    expect(await pickCameraCodec(FHD30)).toBe("vp8")
  })

  it("uses VP8 on Firefox", async () => {
    stubBrowser({ hardware: ["video/H264"], userAgent: "Mozilla/5.0 Firefox/140.0" })
    expect(await pickCameraCodec(FHD30)).toBe("vp8")
  })

  it("skips H.264 once it was observed running in software", async () => {
    stubBrowser({ hardware: ["video/H264"] })
    await verifyHardwareEncoder(
      fakeLocalVideoTrack([
        {
          id: "out",
          type: "outbound-rtp",
          kind: "video",
          codecId: "c1",
          encoderImplementation: "OpenH264",
          powerEfficientEncoder: false,
        },
        { id: "c1", type: "codec", mimeType: "video/H264" },
      ]),
      "h264",
      { label: "Camera", delayMs: 0 },
    )
    expect(await pickCameraCodec(FHD30)).toBe("vp8")
  })
})

describe("buildCameraOptions", () => {
  it("captures 1080p with 360/720 layers on a hardware encoder", () => {
    const { resolution, publishOptions } = buildCameraOptions("h264")
    expect(resolution).toMatchObject({ width: 1920, height: 1080 })
    expect(publishOptions).toMatchObject({
      videoCodec: "h264",
      simulcast: true,
      backupCodec: false,
      videoEncoding: { maxBitrate: 3_000_000, maxFramerate: 30 },
    })
    expect(publishOptions.videoSimulcastLayers?.map((l) => l.height)).toEqual([360, 720])
  })

  it("captures 720p with a single 360p layer in software", () => {
    const { resolution, publishOptions } = buildCameraOptions("vp8")
    expect(resolution).toMatchObject({ width: 1280, height: 720 })
    expect(publishOptions).toMatchObject({
      videoCodec: "vp8",
      simulcast: true,
      videoEncoding: { maxBitrate: 1_700_000, maxFramerate: 30 },
    })
    expect(publishOptions.videoSimulcastLayers?.map((l) => l.height)).toEqual([360])
  })
})

describe("desktop Linux (VA-API)", () => {
  it("publishes screen share as VP8 even when MediaCapabilities reports hardware", async () => {
    stubBrowser({ hardware: ["video/AV1", "video/H264"], userAgent: LINUX_ELECTRON_UA })
    expect(await pickScreenShareCodec(FHD60)).toBe("vp8")
  })

  it("keeps the camera on VP8", async () => {
    stubBrowser({ hardware: ["video/H264"], userAgent: LINUX_ELECTRON_UA })
    expect(await pickCameraCodec(FHD30)).toBe("vp8")
  })

  it("does not treat Android as desktop Linux", async () => {
    stubBrowser({ hardware: ["video/AV1", "video/H264"], userAgent: ANDROID_UA })
    expect(await pickScreenShareCodec(FHD60)).toBe("av1")
    expect(await pickCameraCodec(FHD30)).toBe("h264")
  })
})
