import { describe, expect, it } from "vitest"
import { computeStreamGrid, type GridTile } from "./streamGridLayout"

const R16x9 = 16 / 9
const R21x9 = 21 / 9

const rowsOf = (tiles: GridTile[]) => [...new Set(tiles.map((t) => t.y))].length

const fitsInside = (tiles: GridTile[], width: number, height: number) =>
  tiles.every((t) => t.x >= 0 && t.y >= 0 && t.x + t.w <= width && t.y + t.h <= height)

describe("computeStreamGrid", () => {
  it("returns an empty layout for an unmeasured area or no items", () => {
    expect(computeStreamGrid([R16x9], 0, 600).tiles).toEqual([])
    expect(computeStreamGrid([R16x9], 800, 0).tiles).toEqual([])
    expect(computeStreamGrid([], 800, 600).tiles).toEqual([])
  })

  it("fills the limiting dimension with a single stream", () => {
    const wide = computeStreamGrid([R16x9], 2000, 900, 16)
    expect(wide.tiles[0].h).toBe(900)
    expect(wide.tiles[0].x).toBeGreaterThan(0) // centered horizontally

    const tall = computeStreamGrid([R16x9], 800, 900, 16)
    expect(tall.tiles[0].w).toBe(800)
    expect(tall.tiles[0].y).toBeGreaterThan(0) // centered vertically
  })

  it("gives tiles of mixed aspect ratios the same height in a row that fills the width", () => {
    const width = 1200
    const { tiles } = computeStreamGrid([R16x9, R21x9], width, 300, 16)
    expect(tiles[0].h).toBe(tiles[1].h)
    expect(tiles[0].y).toBe(tiles[1].y)
    expect(tiles[1].w).toBeGreaterThan(tiles[0].w)
    const used = tiles[0].w + 16 + tiles[1].w
    expect(width - used).toBeLessThanOrEqual(2)
  })

  it("lays out three streams in two rows with the lone tile centered", () => {
    const width = 1200
    const height = 750
    const { tiles, scroll } = computeStreamGrid([R16x9, R21x9, R16x9], width, height, 16)
    expect(scroll).toBe(false)
    expect(rowsOf(tiles)).toBe(2)
    expect(fitsInside(tiles, width, height)).toBe(true)
    expect(new Set(tiles.map((t) => t.h)).size).toBe(1)
    const last = tiles[2]
    expect(Math.abs(last.x + last.w / 2 - width / 2)).toBeLessThanOrEqual(1)
  })

  it("keeps every tile inside the area for many streams", () => {
    const ratios = Array.from({ length: 9 }, (_, i) => (i % 3 === 0 ? R21x9 : R16x9))
    const { tiles, scroll } = computeStreamGrid(ratios, 1600, 900, 16)
    expect(scroll).toBe(false)
    expect(tiles).toHaveLength(9)
    expect(fitsInside(tiles, 1600, 900)).toBe(true)
  })

  it("stacks and scrolls when tiles would get too small", () => {
    const ratios = [R16x9, R16x9, R16x9, R16x9]
    const { tiles, scroll, contentHeight } = computeStreamGrid(ratios, 360, 400, 8, 120)
    expect(scroll).toBe(true)
    expect(rowsOf(tiles)).toBe(4)
    expect(tiles.every((t) => t.h >= 120)).toBe(true)
    expect(contentHeight).toBeGreaterThan(400)
  })

  it("handles more streams than the exhaustive search limit", () => {
    const ratios = Array.from({ length: 16 }, () => R16x9)
    const { tiles } = computeStreamGrid(ratios, 1920, 1080, 8, 60)
    expect(tiles).toHaveLength(16)
    expect(fitsInside(tiles, 1920, 1080)).toBe(true)
  })
})
