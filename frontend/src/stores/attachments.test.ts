import { beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import type { TextAttachment } from "@/types/textChat"

// Realistic attachment ids (generated like other server ids).
const IDS = ["20261118101500AtTqKz", "20261118101501BvRmLp", "20261118101502CwSnMq"]

const api = vi.hoisted(() => ({
  uploads: [] as { name: string; meta: unknown }[],
  deleted: [] as string[],
}))
vi.mock("@/services/api", () => ({
  apiService: {
    deleteAttachment: vi.fn(async (id: string) => void api.deleted.push(id)),
    getMyAttachmentUsage: vi.fn(),
  },
  AttachmentUploadError: class extends Error {
    code = "upload_failed"
  },
  uploadTextAttachment: vi.fn(async (_room: string, file: File, meta: unknown) => {
    const id = IDS[api.uploads.length]
    api.uploads.push({ name: file.name, meta })
    const attachment: TextAttachment = {
      id,
      kind: file.type.startsWith("video/")
        ? "video"
        : file.type.startsWith("audio/")
          ? "audio"
          : "image",
      mime: file.type,
      size: file.size,
      filename: file.name,
      has_thumb: false,
      protected: false,
    }
    return { upload_id: id, attachment, evicted: [], usage: null }
  }),
}))
vi.mock("@/utils/compressImage", () => ({ compressImage: vi.fn(async () => null) }))
vi.mock("@/utils/audioPeaks", () => ({
  analyzeAudioFile: vi.fn(async () => null),
  analyzeVideoFile: vi.fn(async () => null),
}))
const edited = vi.hoisted(() => ({ calls: 0, fail: false }))
vi.mock("@/utils/editImage", () => ({
  editImage: vi.fn(async (file: File) => {
    edited.calls++
    if (edited.fail) throw new Error("decode failed")
    return new File(["cropped"], file.name, { type: file.type })
  }),
}))
vi.mock("./config", () => ({
  useConfigStore: () => ({
    attachments: {
      max_per_message: 10,
      max_image_bytes: 1 << 20,
      max_audio_bytes: 1 << 20,
      max_video_bytes: 1 << 20,
    },
  }),
}))

import { useAttachmentsStore } from "./attachments"

const ROOM = "20261110145113MiTbtB"
const flush = () => new Promise((r) => setTimeout(r, 0))

describe("attachments store", () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.uploads = []
    api.deleted = []
    edited.calls = 0
    edited.fail = false
    globalThis.URL.createObjectURL = vi.fn(() => "blob:x")
    globalThis.URL.revokeObjectURL = vi.fn()
  })

  it("hands spoiler ids (images and videos only) to the message", async () => {
    const store = useAttachmentsStore()
    store.addFiles(ROOM, [
      new File(["a"], "a.png", { type: "image/png" }),
      new File(["b"], "b.mp4", { type: "video/mp4" }),
      new File(["c"], "c.mp3", { type: "audio/mpeg" }),
    ])
    await flush()
    const [img, vid, aud] = store.forRoom(ROOM)
    store.setSpoiler(img.localId, true)
    store.setSpoiler(vid.localId, true)
    store.setSpoiler(aud.localId, true) // ignored: audio can't be a spoiler
    const ready = store.takeReady(ROOM)
    expect(ready.ids).toEqual(IDS)
    expect(ready.spoilerIds).toEqual([IDS[0], IDS[1]])
    expect(ready.attachments.map((a) => !!a.spoiler)).toEqual([true, true, false])
  })

  it("re-uploads an edited image and resets to the picked file", async () => {
    const store = useAttachmentsStore()
    const picked = new File(["original"], "p.jpg", { type: "image/jpeg" })
    store.addFiles(ROOM, [picked])
    await flush()
    const u = store.forRoom(ROOM)[0]
    const edit = { rotation: 90 as const, crop: { x: 0, y: 0, w: 10, h: 10 } }

    await store.applyEdit(u.localId, edit)
    await flush()
    let cur = store.forRoom(ROOM)[0]
    expect(edited.calls).toBe(1)
    expect(cur.file).not.toBe(picked)
    expect(cur.sourceFile).toBe(picked)
    expect(cur.edit).toEqual(edit)
    expect(cur.status).toBe("done")
    expect(api.deleted).toEqual([IDS[0]]) // the first upload is dropped
    expect(cur.uploadId).toBe(IDS[1])

    await store.applyEdit(u.localId, null)
    await flush()
    cur = store.forRoom(ROOM)[0]
    expect(cur.file).toBe(picked)
    expect(cur.edit).toBeNull()
    expect(cur.uploadId).toBe(IDS[2])
  })

  it("uploads only the edited copy of an image cropped before attaching", async () => {
    const store = useAttachmentsStore()
    const picked = new File(["original"], "g.jpg", { type: "image/jpeg" })
    const edit = { rotation: 0 as const, crop: { x: 0, y: 0, w: 4, h: 4 } }
    store.addFiles(ROOM, [{ file: picked, edit }])
    await flush()
    const cur = store.forRoom(ROOM)[0]
    expect(edited.calls).toBe(1)
    expect(cur.sourceFile).toBe(picked)
    expect(cur.file).not.toBe(picked)
    expect(cur.edit).toEqual(edit)
    expect(cur.status).toBe("done")
    expect(api.uploads).toHaveLength(1) // the picked file never went up
    expect(api.deleted).toEqual([])
  })

  describe("when the edit chosen before attaching fails", () => {
    const edit = { rotation: 0 as const, crop: { x: 0, y: 0, w: 4, h: 4 } }
    const attachFailing = async () => {
      const store = useAttachmentsStore()
      const picked = new File(["original"], "s.jpg", { type: "image/jpeg" })
      edited.fail = true
      store.addFiles(ROOM, [{ file: picked, edit }])
      await flush()
      return { store, picked, id: store.forRoom(ROOM)[0].localId }
    }

    it("keeps the upload in an error state and never sends the picked file", async () => {
      const { store } = await attachFailing()
      const cur = store.forRoom(ROOM)[0]
      expect(cur.status).toBe("error")
      expect(cur.edit).toEqual(edit)
      expect(api.uploads).toHaveLength(0)
    })

    it("retries the edit, not the upload of the picked file", async () => {
      const { store, picked, id } = await attachFailing()
      store.retry(id)
      await flush()
      expect(store.forRoom(ROOM)[0].status).toBe("error")
      expect(api.uploads).toHaveLength(0)

      edited.fail = false
      store.retry(id)
      await flush()
      const cur = store.forRoom(ROOM)[0]
      expect(cur.status).toBe("done")
      expect(cur.file).not.toBe(picked)
      expect(api.uploads).toHaveLength(1)
    })

    it("does not send the picked file when switching to original quality", async () => {
      const { store, id } = await attachFailing()
      store.setOriginal(id, true)
      await flush()
      expect(store.forRoom(ROOM)[0].status).toBe("error")
      expect(api.uploads).toHaveLength(0)
    })

    it("sends the picked file once the user resets to it", async () => {
      const { store, picked, id } = await attachFailing()
      await store.applyEdit(id, null)
      await flush()
      const cur = store.forRoom(ROOM)[0]
      expect(cur.edit).toBeNull()
      expect(cur.file).toBe(picked)
      expect(cur.status).toBe("done")
      expect(api.uploads).toHaveLength(1)
    })
  })
})
