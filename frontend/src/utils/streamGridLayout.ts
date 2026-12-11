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
