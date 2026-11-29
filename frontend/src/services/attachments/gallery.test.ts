import { afterEach, describe, expect, it, vi } from "vitest"

const platform = vi.hoisted(() => ({
  gallery: {
    release: vi.fn(async () => {}),
    fileUrl: (id: string) => `/_gallery/${id}/file`,
  },
}))
vi.mock("@/services/platform", () => platform)
vi.mock("@capacitor/core", () => ({
  Capacitor: { convertFileSrc: vi.fn((uri: string) => `https://localhost/_capacitor_file_${uri}`) },
}))

import { formatDuration, galleryFileName, readCapturedPhoto, readGalleryItem } from "./gallery"

const ITEM = {
  id: "1000012345",
  kind: "image" as const,
  mime: "image/jpeg",
  size: 4,
  width: 4000,
  height: 3000,
  durationMs: 0,
  name: "IMG_1.jpg",
}
const SHOT = {
  uri: "file:///data/user/0/app.orbital/cache/camera/shot-1.jpg",
  name: "photo-20261129-120000.jpg",
  mime: "image/jpeg",
  size: 4,
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("gallery attachments", () => {
  it("names files after the type they are sent as", () => {
    expect(galleryFileName("IMG_1.HEIC", "image/jpeg")).toBe("IMG_1.jpg")
    expect(galleryFileName("clip.mp4", "video/mp4")).toBe("clip.mp4")
    expect(galleryFileName("a/b/../shot.png", "image/png")).toBe("shot.png")
    expect(galleryFileName("..", "image/webp")).toBe("media.webp")
  })

  it("reads a gallery item from /_gallery/", async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(4)))
    vi.stubGlobal("fetch", fetchMock)

    const file = await readGalleryItem(ITEM)

    expect(fetchMock).toHaveBeenCalledWith("/_gallery/1000012345/file")
    expect(file.name).toBe("IMG_1.jpg")
    expect(file.type).toBe("image/jpeg")
    expect(file.size).toBe(4)
  })

  it("skips the size check for re-encoded HEIC (size 0)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(new Uint8Array(9))),
    )
    const file = await readGalleryItem({ ...ITEM, size: 0, name: "IMG_2.jpg" })
    expect(file.size).toBe(9)
  })

  it("rejects a truncated gallery file", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(new Uint8Array(2))),
    )
    await expect(readGalleryItem(ITEM)).rejects.toThrow("truncated")
  })

  it("reads a camera shot and always releases it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 404 })),
    )
    await expect(readCapturedPhoto(SHOT)).rejects.toThrow("404")
    expect(platform.gallery.release).toHaveBeenCalledWith(SHOT.uri)

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(new Uint8Array(4))),
    )
    const file = await readCapturedPhoto(SHOT)
    expect(file.name).toBe("photo-20261129-120000.jpg")
    expect(platform.gallery.release).toHaveBeenCalledTimes(2)
  })

  it("formats video durations", () => {
    expect(formatDuration(7000)).toBe("0:07")
    expect(formatDuration(750_000)).toBe("12:30")
    expect(formatDuration(3_723_000)).toBe("1:02:03")
  })
})
