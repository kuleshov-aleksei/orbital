// A LiveKit video source for frames that are already encoded (H.264 from
// ffmpeg): LiveKit sends them as they are instead of encoding raw frames.
// rtc-node 1.2.4 doesn't wrap this yet, but its native layer
// (@livekit/rtc-ffi-bindings, the same single copy rtc-node loads; the
// version is pinned to rtc-node's, see test/encoded-source.test.ts) does:
// NewVideoSourceRequest{VIDEO_SOURCE_ENCODED}, CaptureEncodedVideoFrameRequest
// and TakeEncodedVideoSourceFeedbackRequest. This file is the only code that
// talks to the FFI directly. Use it only after a Room has connected (rtc-node
// initializes the FFI then).

import {
  EncodedFrameType,
  FfiHandle,
  FfiRequest,
  FfiResponse,
  VideoCodec,
  VideoSourceType,
  livekitFfiRequest,
  livekitRetrievePtr,
  type PartialMessage,
} from "@livekit/rtc-ffi-bindings"

function request(req: PartialMessage<FfiRequest>) {
  return FfiResponse.fromBinary(livekitFfiRequest(new FfiRequest(req).toBinary())).message
}

export interface EncodedFeedback {
  keyframeRequested: boolean
  /** The bitrate and frame rate the congestion controller asks for, if it changed. */
  rate?: { bitrate: number; fps: number }
}

export class EncodedSource {
  /** What LocalVideoTrack.createVideoTrack reads (source.ffiHandle.handle). */
  readonly ffiHandle: FfiHandle
  readonly width: number
  readonly height: number
  private closed = false

  constructor(width: number, height: number) {
    this.width = width
    this.height = height
    const res = request({
      message: {
        case: "newVideoSource",
        value: { type: VideoSourceType.VIDEO_SOURCE_ENCODED, resolution: { width, height } },
      },
    })
    if (res.case !== "newVideoSource" || !res.value.source?.handle?.id) throw new Error("NewVideoSource (encoded) failed")
    this.ffiHandle = new FfiHandle(res.value.source.handle.id)
  }

  /** Sends one H.264 access unit (Annex-B). False when the source refused it (closed, or not ready yet). */
  capture(data: Uint8Array, key: boolean, timestampUs: number): boolean {
    if (this.closed) return false
    // The pointer must address the bytes themselves: hand over a view that starts at its buffer.
    const bytes = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? data : data.slice()
    const res = request({
      message: {
        case: "captureEncodedVideoFrame",
        value: {
          sourceHandle: this.ffiHandle.handle,
          buffer: { dataPtr: livekitRetrievePtr(bytes), dataLen: BigInt(bytes.byteLength) },
          codec: VideoCodec.H264,
          frameType: key ? EncodedFrameType.ENCODED_FRAME_KEY : EncodedFrameType.ENCODED_FRAME_DELTA,
          width: this.width,
          height: this.height,
          timestampUs: BigInt(timestampUs),
        },
      },
    })
    return res.case === "captureEncodedVideoFrame" && res.value.accepted === true
  }

  /** What the passthrough encoder asked for since the last call. */
  feedback(): EncodedFeedback {
    if (this.closed) return { keyframeRequested: false }
    const res = request({
      message: { case: "takeEncodedVideoSourceFeedback", value: { sourceHandle: this.ffiHandle.handle } },
    })
    if (res.case !== "takeEncodedVideoSourceFeedback") return { keyframeRequested: false }
    const rc = res.value.rateControl
    return {
      keyframeRequested: res.value.keyframeRequested === true,
      rate: rc ? { bitrate: Number(rc.targetBitrateBps ?? 0), fps: rc.framerateFps ?? 0 } : undefined,
    }
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.ffiHandle.dispose()
  }
}
