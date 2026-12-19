import { describe, expect, it } from "vitest"
import { nextTick, ref, shallowRef } from "vue"
import {
  useCallTiles,
  type AvailableShareTileData,
  type CameraTileData,
  type ScreenShareTileData,
} from "./useCallTiles"
import type { User } from "@/types"

const ALICE = "qkUrdzLDoqslx8EEy2cM7Q=="
const BOB = "Zx3-_Lq0fVv7Hk2mPa9wRg=="
const CAROL = "b4Ny/8Tq+1ZrWc5xKe0uIw=="

const user = (id: string): User => ({ id, nickname: id }) as User

const screen = (userId: string, isSelfView = false): ScreenShareTileData => ({
  userId,
  userNickname: userId,
  videoTrack: null,
  audioTrack: null,
  quality: "adaptive",
  isSelfView,
})

const camera = (userId: string, isSelfView = false): CameraTileData => ({
  userId,
  userNickname: userId,
  videoTrack: null,
  isSelfView,
})

function setup() {
  const screenShares = shallowRef<ScreenShareTileData[]>([])
  const cameraStreams = shallowRef<CameraTileData[]>([])
  const availableScreenShares = ref<AvailableShareTileData[]>([])
  const users = ref<User[]>([user(ALICE), user(BOB), user(CAROL)])
  const tiles = useCallTiles({ screenShares, cameraStreams, availableScreenShares, users })
  return { screenShares, cameraStreams, availableScreenShares, users, ...tiles }
}

const keys = (list: { key: string }[]) => list.map((t) => t.key)

describe("useCallTiles", () => {
  it("has no video and every user in the strip when nobody streams", () => {
    const s = setup()
    expect(s.hasVideo.value).toBe(false)
    expect(s.stripUsers.value.map((u) => u.id)).toEqual([ALICE, BOB, CAROL])
  })

  it("puts every stream on the stage and lets a camera replace its owner's card", () => {
    const s = setup()
    s.screenShares.value = [screen(BOB)]
    s.cameraStreams.value = [camera(BOB), camera(`${ALICE}-self`, true)]
    s.availableScreenShares.value = [{ userId: CAROL, userNickname: CAROL, quality: "adaptive" }]

    expect(new Set(keys(s.stageTiles.value))).toEqual(
      new Set([`screen-${BOB}`, `camera-${BOB}`, `camera-${ALICE}-self`, `placeholder-${CAROL}`]),
    )
    expect(keys(s.tiles.value).indexOf(`screen-${BOB}`)).toBeLessThan(
      keys(s.tiles.value).indexOf(`camera-${BOB}`),
    )
    expect(keys(s.tiles.value)[s.tiles.value.length - 1]).toBe(`placeholder-${CAROL}`)
    // A screen share keeps the card; cameras (own one too) replace it
    expect(s.stripUsers.value.map((u) => u.id)).toEqual([CAROL])
    expect(s.thumbTiles.value).toEqual([])
  })

  it("moves the other streams into the strip while one is focused", () => {
    const s = setup()
    s.screenShares.value = [screen(BOB)]
    s.cameraStreams.value = [camera(CAROL)]

    s.toggleFocus(`screen-${BOB}`)
    expect(keys(s.stageTiles.value)).toEqual([`screen-${BOB}`])
    expect(keys(s.thumbTiles.value)).toEqual([`camera-${CAROL}`])

    s.toggleFocus(`camera-${CAROL}`)
    expect(keys(s.stageTiles.value)).toEqual([`camera-${CAROL}`])

    s.toggleFocus(`camera-${CAROL}`)
    expect(s.focusedKey.value).toBeNull()
    expect(s.thumbTiles.value).toEqual([])
  })

  it("clears focus when the focused stream ends", async () => {
    const s = setup()
    s.screenShares.value = [screen(BOB), screen(CAROL)]
    s.focus(`screen-${BOB}`)
    s.screenShares.value = [screen(CAROL)]
    await nextTick()
    expect(s.focusedKey.value).toBeNull()
    expect(keys(s.stageTiles.value)).toEqual([`screen-${CAROL}`])
  })

  it("keeps focus when a focused placeholder turns into the stream being watched", async () => {
    const s = setup()
    s.availableScreenShares.value = [{ userId: BOB, userNickname: BOB, quality: "adaptive" }]
    s.focus(`placeholder-${BOB}`)
    s.availableScreenShares.value = []
    s.screenShares.value = [screen(BOB)]
    await nextTick()
    expect(s.focusedKey.value).toBe(`screen-${BOB}`)
  })

  it("pushes the own screen share into the strip until it is focused or ends", async () => {
    const s = setup()
    s.screenShares.value = [screen(`${ALICE}-self`, true), screen(BOB)]
    s.hideOwnScreen()
    expect(keys(s.stageTiles.value)).toEqual([`screen-${BOB}`])
    expect(keys(s.thumbTiles.value)).toEqual([`screen-${ALICE}-self`])

    s.toggleFocus(`screen-${ALICE}-self`)
    expect(s.ownScreenHidden.value).toBe(false)
    expect(keys(s.stageTiles.value)).toEqual([`screen-${ALICE}-self`])

    s.clearFocus()
    s.hideOwnScreen()
    s.screenShares.value = [screen(BOB)]
    await nextTick()
    expect(s.ownScreenHidden.value).toBe(false)
  })
})
