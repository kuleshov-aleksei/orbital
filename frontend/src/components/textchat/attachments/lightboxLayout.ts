/** Layout for AttachmentLightbox: where each image sits in the stage. */

export type Size = { w: number; h: number }
export type Frame = { left: number; top: number; width: number; height: number; exact: boolean }

/** Space kept around an image inside the stage. */
export const FRAME_MARGIN = 16
/** Extra space between neighbouring images while swiping (on top of the margins). */
export const SLIDE_GAP = 24

/**
 * The image fitted into the stage, centred and never upscaled. Without a known
 * size the frame fills the stage (minus the margin) and the image is contained in
 * it (`exact: false`). Null until the stage is measured.
 */
export function fitFrame(stage: Size, dims: Size | null): Frame | null {
  const { w: sw, h: sh } = stage
  if (!sw || !sh) return null
  const aw = Math.max(1, sw - 2 * FRAME_MARGIN)
  const ah = Math.max(1, sh - 2 * FRAME_MARGIN)
  if (!dims?.w || !dims?.h) {
    return { left: FRAME_MARGIN, top: FRAME_MARGIN, width: aw, height: ah, exact: false }
  }
  const scale = Math.min(1, aw / dims.w, ah / dims.h)
  const width = dims.w * scale
  const height = dims.h * scale
  return { left: (sw - width) / 2, top: (sh - height) / 2, width, height, exact: true }
}

/** Horizontal distance between two neighbouring slides. */
export function slidePitch(stageWidth: number): number {
  return stageWidth + SLIDE_GAP
}

/**
 * How long the track takes to finish a committed swipe: the remaining distance at
 * the finger's release speed (px/ms), within sensible bounds.
 */
export function slideDuration(remaining: number, speed: number): number {
  const v = Math.max(Math.abs(speed), 1.2)
  return Math.round(Math.min(260, Math.max(120, Math.abs(remaining) / v)))
}
