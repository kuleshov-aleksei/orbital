// Grid layout for video tiles (screen shares, cameras) with mixed aspect ratios.
//
// Every tile gets the same height and keeps its own aspect ratio, so 16:9 and 21:9 streams sit
// side by side without letterboxing. Items keep their order and are split into rows; the split
// that gives the tallest tiles wins. Rows narrower than the area are centered horizontally and
// the whole block is centered vertically.

export interface GridTile {
  x: number
  y: number
  w: number
  h: number
}

export interface StreamGridLayout {
  /** Same order as the input aspect ratios */
  tiles: GridTile[]
  contentHeight: number
  /** Tiles would be too small to fit the area; the layout overflows vertically */
  scroll: boolean
}

const EMPTY: StreamGridLayout = { tiles: [], contentHeight: 0, scroll: false }

// Above this many items, only balanced splits are tried instead of all 2^(n-1)
const EXHAUSTIVE_LIMIT = 12

// Row sizes for every way to split n ordered items into rows. Splits that put more items
// in earlier rows come first, so ties favour a fuller top row.
function rowSplits(n: number): number[][] {
  const splits: number[][] = []
  if (n <= EXHAUSTIVE_LIMIT) {
    for (let mask = (1 << (n - 1)) - 1; mask >= 0; mask--) {
      const sizes: number[] = []
      let size = 1
      for (let i = 0; i < n - 1; i++) {
        if (mask & (1 << i)) {
          sizes.push(size)
          size = 1
        } else {
          size++
        }
      }
      sizes.push(size)
      splits.push(sizes)
    }
    return splits
  }
  for (let rows = 1; rows <= n; rows++) {
    const base = Math.floor(n / rows)
    const extra = n % rows
    splits.push(Array.from({ length: rows }, (_, i) => base + (i < extra ? 1 : 0)))
  }
  return splits
}

// Tallest tile height for which every row fits the width
function widthLimitedHeight(sizes: number[], ratios: number[], width: number, gap: number) {
  let h = Infinity
  let start = 0
  for (const size of sizes) {
    let sum = 0
    for (let i = start; i < start + size; i++) sum += ratios[i]
    start += size
    h = Math.min(h, (width - (size - 1) * gap) / sum)
  }
  return h
}

export function computeStreamGrid(
  ratios: number[],
  width: number,
  height: number,
  gap = 16,
  minTileHeight = 120,
): StreamGridLayout {
  const n = ratios.length
  if (n === 0 || !(width > 0) || !(height > 0)) return EMPTY
  const safeRatios = ratios.map((r) => (Number.isFinite(r) && r > 0 ? r : 16 / 9))
  const splits = rowSplits(n)

  // Fit the area: the tile height is limited by both the widest row and the row count
  let best: { sizes: number[]; h: number } | null = null
  for (const sizes of splits) {
    const rows = sizes.length
    const h = Math.min(
      widthLimitedHeight(sizes, safeRatios, width, gap),
      (height - (rows - 1) * gap) / rows,
    )
    if (!(h > 0)) continue
    if (!best || h > best.h + 1e-6 || (Math.abs(h - best.h) <= 1e-6 && rows < best.sizes.length)) {
      best = { sizes, h }
    }
  }

  let scroll = false
  if (!best || best.h < minTileHeight) {
    // Too many tiles for the area: use the fewest rows that keep tiles readable, and scroll
    // (or, when even one tile per row is too small, the tallest tiles)
    scroll = true
    const candidates = splits
      .map((sizes) => ({ sizes, h: widthLimitedHeight(sizes, safeRatios, width, gap) }))
      .filter((c) => c.h > 0)
    const readable = candidates.filter((c) => c.h >= minTileHeight)
    const preferFewRows = readable.length > 0
    best = null
    for (const c of preferFewRows ? readable : candidates) {
      if (!best) {
        best = c
        continue
      }
      const fewerRows = preferFewRows && c.sizes.length < best.sizes.length
      const sameRows = !preferFewRows || c.sizes.length === best.sizes.length
      if (fewerRows || (sameRows && c.h > best.h + 1e-6)) best = c
    }
    if (!best) return EMPTY
  }

  const h = Math.floor(best.h)
  const rows = best.sizes.length
  const contentHeight = rows * h + (rows - 1) * gap
  const top = scroll ? 0 : Math.max(0, Math.floor((height - contentHeight) / 2))
  const tiles: GridTile[] = []
  let start = 0
  best.sizes.forEach((size, row) => {
    const widths = safeRatios.slice(start, start + size).map((r) => Math.floor(r * h))
    const rowWidth = widths.reduce((a, b) => a + b, 0) + (size - 1) * gap
    let x = Math.max(0, Math.floor((width - rowWidth) / 2))
    const y = top + row * (h + gap)
    for (const w of widths) {
      tiles.push({ x, y, w, h })
      x += w + gap
    }
    start += size
  })

  return { tiles, contentHeight, scroll }
}

// Unified call layout: a stage of video tiles above a strip that holds stream thumbnails
// (streams pushed off the stage by focus) and the avatar cards of everyone without a tile.

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface CallLayoutInput {
  width: number
  height: number
  /** Aspect ratios of the tiles on the stage (one when a stream is focused) */
  stageRatios: number[]
  /** Aspect ratios of the streams shown as thumbnails in the strip */
  thumbRatios: number[]
  /** Avatar cards also live in the strip */
  hasCards: boolean
  stripCollapsed: boolean
  /** The layout fills the screen: stage only, no strip */
  fullscreen: boolean
  /** Phone-sized strip */
  compact?: boolean
  gap?: number
}

export interface CallLayout {
  stage: Rect
  /** Same order as stageRatios */
  stageTiles: GridTile[]
  strip: Rect
  /** Same order as thumbRatios; null when the strip hides them (collapsed, fullscreen) */
  thumbs: (GridTile | null)[]
  /** Strip space to the right of the thumbnails, for the avatar cards */
  cardsArea: Rect
}

export const STRIP_HEIGHT = 104
export const STRIP_HEIGHT_COMPACT = 80
export const STRIP_COLLAPSED_HEIGHT = 40
// Vertical padding inside the expanded strip, around thumbnails and cards
export const STRIP_PADDING = 8
// Thumbnails may take at most this share of the strip width while there are also cards
const THUMBS_MAX_SHARE = 0.6
// The strip's own control (collapse button) on its right end
export const STRIP_CONTROL_WIDTH = 32

export function computeCallLayout(input: CallLayoutInput): CallLayout {
  const { width, height, stageRatios, thumbRatios, hasCards, stripCollapsed, fullscreen } = input
  const gap = input.gap ?? 16
  const hasStripContent = hasCards || thumbRatios.length > 0

  let stripH = 0
  if (!fullscreen && hasStripContent) {
    if (stripCollapsed) stripH = STRIP_COLLAPSED_HEIGHT
    else stripH = input.compact ? STRIP_HEIGHT_COMPACT : STRIP_HEIGHT
  }
  const stageH = Math.max(0, height - (stripH > 0 ? stripH + gap : 0))
  const stage: Rect = { x: 0, y: 0, w: Math.max(0, width), h: stageH }
  const strip: Rect = { x: 0, y: height - stripH, w: Math.max(0, width), h: stripH }

  // The stage always fits: no scrolling, tiles just get smaller
  const stageTiles = computeStreamGrid(stageRatios, stage.w, stage.h, gap, 0).tiles

  const thumbs: (GridTile | null)[] = thumbRatios.map(() => null)
  let cardsX = 0
  const showThumbs = stripH > 0 && !stripCollapsed && thumbRatios.length > 0 && width > 0
  if (showThumbs) {
    const innerW = Math.max(0, width - STRIP_CONTROL_WIDTH - gap / 2)
    const maxW = hasCards ? Math.floor(innerW * THUMBS_MAX_SHARE) : innerW
    const thumbGap = gap / 2
    const ratios = thumbRatios.map((r) => (Number.isFinite(r) && r > 0 ? r : 16 / 9))
    const ratioSum = ratios.reduce((a, b) => a + b, 0)
    const fullH = stripH - 2 * STRIP_PADDING
    const fitH = (maxW - (ratios.length - 1) * thumbGap) / ratioSum
    const h = Math.max(1, Math.floor(Math.min(fullH, fitH)))
    const y = strip.y + Math.floor((stripH - h) / 2)
    let x = 0
    ratios.forEach((r, i) => {
      const w = Math.max(1, Math.floor(r * h))
      thumbs[i] = { x, y, w, h }
      x += w + thumbGap
    })
    cardsX = x - thumbGap + gap
  }

  const cardsArea: Rect = {
    x: cardsX,
    y: strip.y,
    w: Math.max(0, width - cardsX),
    h: stripH,
  }

  return { stage, stageTiles, strip, thumbs, cardsArea }
}
