import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { effectScope, nextTick, ref } from "vue"

const api = vi.hoisted(() => ({ getAttachmentUrls: vi.fn() }))
vi.mock("@/services/api", () => ({ apiService: api }))
vi.mock("@/services/electron", () => ({ isElectron: () => false }))
vi.mock("@/stores/connection", () => ({ useConnectionStore: () => ({ isOnline: true }) }))
vi.mock("@/services/attachments/mediaCache", () => ({
  initMediaCache: vi.fn(),
  isMediaCached: () => false,
  markMediaMissing: vi.fn(),
  mediaCacheAvailable: () => false,
  mediaKey: (id: string, v: string) => `${id}_${v}`,
  mediaUrl: (key: string) => key,
  noteMediaMiss: vi.fn(),
}))

import type { AttachmentVariant } from "@/types/textChat"

// A fresh module per test: it keeps a URL cache and a batch queue.
let useAttachmentUrl: typeof import("./urls").useAttachmentUrl

let seq = 0
const nextId = () => `20261203165616a${(seq++).toString().padStart(5, "0")}`

/** Answers every batch only when `release()` is called. */
function holdBatches() {
  const pending: (() => void)[] = []
  api.getAttachmentUrls.mockImplementation(
    (items: { id: string; variant: AttachmentVariant }[]) =>
      new Promise((resolve) =>
        pending.push(() =>
          resolve({
            urls: Object.fromEntries(
              items.map((i) => [
                `${i.id}:${i.variant}`,
                { url: `https://s3.test/${i.id}/${i.variant}`, expires_at: Date.now() + 3_600_000 },
              ]),
            ),
            gone: [],
          }),
        ),
      ),
  )
  return {
    release: async () => {
      pending.splice(0).forEach((r) => r())
      await vi.runAllTimersAsync()
    },
  }
}

describe("useAttachmentUrl", () => {
  beforeEach(async () => {
    vi.resetModules()
    ;({ useAttachmentUrl } = await import("./urls"))
    vi.useFakeTimers()
    // onBeforeUnmount outside a component only warns.
    vi.spyOn(console, "warn").mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  function setup(firstId: string, firstVariant: AttachmentVariant = "original") {
    const id = ref<string | null>(firstId)
    const variant = ref<AttachmentVariant>(firstVariant)
    const scope = effectScope()
    const result = scope.run(() =>
      useAttachmentUrl(
        () => id.value,
        () => variant.value,
      ),
    )!
    return { id, variant, scope, ...result }
  }

  it("drops the previous attachment's URL as soon as the id changes", async () => {
    const batches = holdBatches()
    const [a, b] = [nextId(), nextId()]
    const { id, url, scope } = setup(a)
    await vi.runAllTimersAsync()
    await batches.release()
    expect(url.value).toBe(`https://s3.test/${a}/original`)

    id.value = b
    await nextTick()
    // While b's lookup is in flight, nothing (never a's file) is shown.
    expect(url.value).toBeNull()
    await vi.runAllTimersAsync()
    await batches.release()
    expect(url.value).toBe(`https://s3.test/${b}/original`)
    scope.stop()
  })

  it("keeps the URL while another variant of the same attachment loads", async () => {
    const batches = holdBatches()
    const a = nextId()
    const { variant, url, scope } = setup(a, "thumb")
    await vi.runAllTimersAsync()
    await batches.release()
    expect(url.value).toBe(`https://s3.test/${a}/thumb`)

    variant.value = "original"
    await nextTick()
    expect(url.value).toBe(`https://s3.test/${a}/thumb`)
    await vi.runAllTimersAsync()
    await batches.release()
    expect(url.value).toBe(`https://s3.test/${a}/original`)
    scope.stop()
  })
})
