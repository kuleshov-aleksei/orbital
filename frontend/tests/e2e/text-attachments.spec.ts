import { test, expect } from "@playwright/test"
import {
  ADMIN_EMAIL,
  TEST_PASSWORD,
  deleteRoom,
  ensureAdmin,
  loginMobile,
  loginViaUi,
  touchDrag,
} from "./_helpers"

const BACKEND_URL = "http://127.0.0.1:8080"

// Attachments (docs/specs/CHAT_SYSTEM.md §7.12) need Meilisearch (make meili-up)
// and the dev Garage (make garage-up, GARAGE_DEFAULT_* in .env). The test skips
// when the backend runs without them, e.g. in the Docker runner.
test("attach an image, view, protect, list on /files, delete", async ({ page, request }) => {
  const health = await (await request.get(`${BACKEND_URL}/api/health`)).text()
  test.skip(!health.includes('"text_channels":"ok"'), "text channels are off (make meili-up)")
  const config = (await (await request.get(`${BACKEND_URL}/api/config`)).json()) as {
    attachments?: unknown
  }
  test.skip(!config.attachments, "attachments are off (make garage-up, GARAGE_DEFAULT_* in .env)")

  const admin = await ensureAdmin(request)
  const name = `e2e-files-${Date.now().toString(36)}`
  const res = await request.post(`${BACKEND_URL}/api/rooms`, {
    data: { name, type: "text", max_users: 10 },
    headers: { Authorization: `Bearer ${admin.token}` },
  })
  expect(res.ok(), await res.text()).toBeTruthy()
  const room = (await res.json()) as { id: string }

  try {
    await loginViaUi(page, ADMIN_EMAIL, TEST_PASSWORD)
    await page.locator(".room-card").filter({ hasText: name }).click()
    await expect(page.getByTestId("text-channel-view")).toBeVisible()

    // A noisy 3000x200 PNG, wider than the 2560 px storage cap.
    const wide = await page.evaluate(async () => {
      const canvas = document.createElement("canvas")
      canvas.width = 3000
      canvas.height = 200
      const ctx = canvas.getContext("2d")!
      const data = ctx.createImageData(3000, 200)
      for (let i = 0; i < data.data.length; i++) data.data[i] = (i * 2654435761) >>> 24
      ctx.putImageData(data, 0, 0)
      const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), "image/png"))
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let bin = ""
      for (const b of bytes) bin += String.fromCharCode(b)
      return btoa(bin)
    })

    // Upload through the hidden input, then send an attachment-only message.
    await page
      .getByTestId("attach-input")
      .setInputFiles({ name: "wide.png", mimeType: "image/png", buffer: Buffer.from(wide, "base64") })
    const chip = page.getByTestId("composer-upload")
    await expect(chip).toHaveCount(1)
    // Enter while uploading only shows "Wait for the uploads to finish".
    await expect(chip.getByRole("progressbar")).toHaveCount(0)
    await expect(chip).not.toContainText("Retry")
    // HD on and off again: each switch drops the upload and sends it anew.
    const hd = chip.getByTestId("composer-upload-hd")
    await expect(hd).toHaveAttribute("title", /^Compressed/)
    await hd.click()
    await expect(hd).toHaveAttribute("aria-pressed", "true")
    await expect(chip.getByRole("progressbar")).toHaveCount(0)
    await hd.click()
    await expect(hd).toHaveAttribute("aria-pressed", "false")
    await expect(chip.getByRole("progressbar")).toHaveCount(0)
    await expect(chip).not.toContainText("Retry")
    await page.getByTestId("text-composer").press("Enter")
    await expect(page.getByTestId("composer-upload")).toHaveCount(0)

    // The image loads from a presigned S3 URL, never from /api/.
    const tile = page.getByTestId("text-message").getByTestId("attachment-image")
    await expect(tile).toBeVisible()
    const img = tile.locator("img")
    await expect(img).toHaveJSProperty("complete", true)
    expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0)
    expect(await img.getAttribute("src")).not.toContain("/api/")

    await tile.click()
    await expect(page.getByTestId("attachment-lightbox")).toBeVisible()
    // Stored compressed: WebP, scaled down to the 2560 px cap.
    const original = page.getByTestId("attachment-lightbox").locator('img[alt="wide.webp"]')
    await expect(original).toHaveJSProperty("complete", true)
    expect(await original.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(2560)
    await page.keyboard.press("Escape")
    await expect(page.getByTestId("attachment-lightbox")).toHaveCount(0)

    // Copy image: the clipboard receives real PNG bytes (WebP is rasterized).
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"])
    await tile.click({ button: "right" })
    await page.getByTestId("attachment-copy").click()
    await expect(page.getByTestId("attachment-note")).toHaveText("Copied image to clipboard")
    const copied = await page.evaluate(async () => {
      const items = await navigator.clipboard.read()
      const item = items.find((i) => i.types.includes("image/png"))
      if (!item) return null
      const blob = await item.getType("image/png")
      return { type: blob.type, size: blob.size }
    })
    expect(copied?.type).toBe("image/png")
    expect(copied?.size ?? 0).toBeGreaterThan(0)

    // Protect from the context menu: the lock badge comes back via the socket.
    await tile.click({ button: "right" })
    await page.getByTestId("attachment-protect").click()
    await expect(page.getByLabel("Protected from auto-removal")).toBeVisible()

    // The storage page lists the file as protected.
    const files = await page.context().newPage()
    await files.goto("/files")
    const row = files.getByTestId("my-file-row").filter({ hasText: "wide.webp" })
    await expect(row).toHaveCount(1)
    await files.close()

    // Delete (two clicks to confirm): the message keeps a tombstone.
    await tile.click({ button: "right" })
    await page.getByTestId("attachment-delete").click()
    await page.getByTestId("attachment-delete").click()
    await expect(page.getByTestId("attachment-tombstone")).toContainText("removed (by uploader)")
    await expect(page.getByTestId("attachment-image")).toHaveCount(0)
  } finally {
    await deleteRoom(request, room.id, admin.token)
  }
})

test("crop/rotate an image and send it as a spoiler", async ({ page, request }) => {
  const health = await (await request.get(`${BACKEND_URL}/api/health`)).text()
  test.skip(!health.includes('"text_channels":"ok"'), "text channels are off (make meili-up)")
  const config = (await (await request.get(`${BACKEND_URL}/api/config`)).json()) as {
    attachments?: unknown
  }
  test.skip(!config.attachments, "attachments are off (make garage-up, GARAGE_DEFAULT_* in .env)")

  const admin = await ensureAdmin(request)
  const name = `e2e-spoiler-${Date.now().toString(36)}`
  const res = await request.post(`${BACKEND_URL}/api/rooms`, {
    data: { name, type: "text", max_users: 10 },
    headers: { Authorization: `Bearer ${admin.token}` },
  })
  expect(res.ok(), await res.text()).toBeTruthy()
  const room = (await res.json()) as { id: string }

  try {
    await loginViaUi(page, ADMIN_EMAIL, TEST_PASSWORD)
    await page.locator(".room-card").filter({ hasText: name }).click()
    await expect(page.getByTestId("text-channel-view")).toBeVisible()

    // A 300x200 PNG.
    const png = await page.evaluate(async () => {
      const canvas = document.createElement("canvas")
      canvas.width = 300
      canvas.height = 200
      const ctx = canvas.getContext("2d")!
      ctx.fillStyle = "#3a7"
      ctx.fillRect(0, 0, 300, 200)
      ctx.fillStyle = "#e33"
      ctx.fillRect(0, 0, 150, 100)
      const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), "image/png"))
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let bin = ""
      for (const b of bytes) bin += String.fromCharCode(b)
      return btoa(bin)
    })
    await page
      .getByTestId("attach-input")
      .setInputFiles({ name: "pic.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") })
    const chip = page.getByTestId("composer-upload")
    await expect(chip.getByRole("progressbar")).toHaveCount(0)

    // Rotate right (200x300), then a 1:1 crop (200x200).
    await chip.getByTestId("composer-upload-edit").click()
    const editor = page.getByTestId("image-edit-modal")
    await expect(editor).toBeVisible()
    await editor.getByTestId("image-edit-rotate-right").click()
    await editor.getByTestId("image-edit-ratio-1:1").click()
    await expect(editor).toContainText("200 × 200")
    await editor.getByTestId("image-edit-apply").click()
    await expect(editor).toHaveCount(0)
    await expect(chip).toContainText("Edited")
    await expect(chip.getByRole("progressbar")).toHaveCount(0)
    await expect(chip).not.toContainText("Retry")

    await chip.getByTestId("composer-upload-spoiler").click()
    await expect(chip.getByTestId("composer-upload-spoiler")).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    await page.getByTestId("text-composer").press("Enter")
    await expect(page.getByTestId("composer-upload")).toHaveCount(0)

    // The sent tile is hidden until clicked; the first click only reveals it.
    const tile = page.getByTestId("text-message").getByTestId("attachment-image")
    await expect(tile).toHaveAttribute("data-spoiler", "hidden")
    await expect(tile.getByTestId("attachment-spoiler")).toBeVisible()
    // The server-side copy carries the crop.
    await expect(tile).toHaveAttribute("style", /aspect-ratio: 200 \/ 200/)
    // A hidden spoiler cannot be copied: that would bypass the cover.
    await tile.click({ button: "right" })
    await expect(page.getByTestId("attachment-menu")).toBeVisible()
    await expect(page.getByTestId("attachment-copy")).toHaveCount(0)
    await page.keyboard.press("Escape")
    await expect(page.getByTestId("attachment-menu")).toHaveCount(0)
    await tile.click()
    await expect(tile).not.toHaveAttribute("data-spoiler", "hidden")
    await expect(page.getByTestId("attachment-lightbox")).toHaveCount(0)
    // Once revealed, the image can be copied.
    await tile.click({ button: "right" })
    await expect(page.getByTestId("attachment-copy")).toHaveCount(1)
    await page.keyboard.press("Escape")
    await expect(page.getByTestId("attachment-menu")).toHaveCount(0)
    await tile.click()
    await expect(page.getByTestId("attachment-lightbox")).toBeVisible()
  } finally {
    await deleteRoom(request, room.id, admin.token)
  }
})

test("swipe between images in the lightbox", async ({ page, request }) => {
  const health = await (await request.get(`${BACKEND_URL}/api/health`)).text()
  test.skip(!health.includes('"text_channels":"ok"'), "text channels are off (make meili-up)")
  const config = (await (await request.get(`${BACKEND_URL}/api/config`)).json()) as {
    attachments?: unknown
  }
  test.skip(!config.attachments, "attachments are off (make garage-up, GARAGE_DEFAULT_* in .env)")

  const admin = await ensureAdmin(request)
  const name = `e2e-swipe-${Date.now().toString(36)}`
  const res = await request.post(`${BACKEND_URL}/api/rooms`, {
    data: { name, type: "text", max_users: 10 },
    headers: { Authorization: `Bearer ${admin.token}` },
  })
  expect(res.ok(), await res.text()).toBeTruthy()
  const room = (await res.json()) as { id: string }

  try {
    await loginViaUi(page, ADMIN_EMAIL, TEST_PASSWORD)
    await page.locator(".room-card").filter({ hasText: name }).click()
    await expect(page.getByTestId("text-channel-view")).toBeVisible()

    // Three solid images of different sizes and colours.
    const files = await page.evaluate(async () => {
      const specs = [
        { name: "one.png", w: 400, h: 300, color: "#c33" },
        { name: "two.png", w: 300, h: 500, color: "#3c3" },
        { name: "three.png", w: 500, h: 250, color: "#33c" },
      ]
      const out: { name: string; data: string }[] = []
      for (const s of specs) {
        const canvas = document.createElement("canvas")
        canvas.width = s.w
        canvas.height = s.h
        const ctx = canvas.getContext("2d")!
        ctx.fillStyle = s.color
        ctx.fillRect(0, 0, s.w, s.h)
        const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), "image/png"))
        const bytes = new Uint8Array(await blob.arrayBuffer())
        let bin = ""
        for (const b of bytes) bin += String.fromCharCode(b)
        out.push({ name: s.name, data: btoa(bin) })
      }
      return out
    })
    await page.getByTestId("attach-input").setInputFiles(
      files.map((f) => ({
        name: f.name,
        mimeType: "image/png",
        buffer: Buffer.from(f.data, "base64"),
      })),
    )
    const chips = page.getByTestId("composer-upload")
    await expect(chips).toHaveCount(3)
    await expect(page.getByTestId("composer-upload").getByRole("progressbar")).toHaveCount(0)
    await page.getByTestId("text-composer").press("Enter")
    await expect(page.getByTestId("composer-upload")).toHaveCount(0)

    const tiles = page.getByTestId("text-message").getByTestId("attachment-image")
    await expect(tiles).toHaveCount(3)
    await tiles.first().click()
    const lightbox = page.getByTestId("attachment-lightbox")
    await expect(lightbox).toBeVisible()
    await expect(lightbox).toContainText("1 / 3")
    const active = lightbox.locator("[data-active]")
    await expect(active.locator('img[alt="one.webp"]')).toHaveJSProperty("complete", true)

    // A touch drag to the left: the next image follows the finger into view.
    const drag = await touchDrag(lightbox.locator(".touch-none"))
    const box = drag.box
    // The next image waits, already rendered, to the right of the stage.
    const nextLeft = () =>
      lightbox.evaluate((root, right) => {
        const el = [...root.querySelectorAll<HTMLElement>(".touch-none > div")].find(
          (f) => !f.hasAttribute("data-active") && f.getBoundingClientRect().left >= right - 400,
        )
        if (!el) return null
        el.dataset.probe = "next"
        return el.getBoundingClientRect().left
      }, box.x + box.width)
    const restLeft = await nextLeft()
    expect(restLeft).not.toBeNull()
    expect(restLeft!).toBeGreaterThanOrEqual(box.x + box.width)

    // It follows the finger while dragging.
    await drag.down()
    await drag.move(-200, 0, 10)
    expect((await nextLeft())!).toBeCloseTo(restLeft! - 200, 0)

    // Past a fifth of the stage and released at rest: it commits to the next image,
    // and the element that slid in stays (no remount, no stale image).
    await drag.move(-box.width * 0.3)
    await page.waitForTimeout(150)
    await drag.up()
    await expect(lightbox).toContainText("2 / 3")
    await expect(active).toHaveAttribute("data-probe", "next")
    await expect(active.locator('img[alt="two.webp"]')).toHaveJSProperty("complete", true)
    // Settled in place: the frame sits inside the stage.
    const frame = (await active.boundingBox())!
    expect(frame.x).toBeGreaterThanOrEqual(box.x)
    expect(frame.x + frame.width).toBeLessThanOrEqual(box.x + box.width)
  } finally {
    await deleteRoom(request, room.id, admin.token)
  }
})

test.describe("mobile", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test("preview picked photos full screen, swipe between them and crop one", async ({
    page,
    request,
  }) => {
    const health = await (await request.get(`${BACKEND_URL}/api/health`)).text()
    test.skip(!health.includes('"text_channels":"ok"'), "text channels are off (make meili-up)")
    const config = (await (await request.get(`${BACKEND_URL}/api/config`)).json()) as {
      attachments?: unknown
    }
    test.skip(!config.attachments, "attachments are off (make garage-up, GARAGE_DEFAULT_* in .env)")

    const admin = await ensureAdmin(request)
    const name = `e2e-mcrop-${Date.now().toString(36)}`
    const res = await request.post(`${BACKEND_URL}/api/rooms`, {
      data: { name, type: "text", max_users: 10 },
      headers: { Authorization: `Bearer ${admin.token}` },
    })
    expect(res.ok(), await res.text()).toBeTruthy()
    const room = (await res.json()) as { id: string }

    try {
      await loginMobile(page, ADMIN_EMAIL)
      await page.locator(".room-card:visible").filter({ hasText: name }).click()
      await expect(page.getByTestId("text-channel-view")).toBeVisible()

      // Two PNGs: 300x200 and 200x300.
      const pngs = await page.evaluate(async () => {
        const out: string[] = []
        for (const [w, h, color] of [
          [300, 200, "#37a"],
          [200, 300, "#a73"],
        ] as const) {
          const canvas = document.createElement("canvas")
          canvas.width = w
          canvas.height = h
          const ctx = canvas.getContext("2d")!
          ctx.fillStyle = color
          ctx.fillRect(0, 0, w, h)
          const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), "image/png"))
          const bytes = new Uint8Array(await blob.arrayBuffer())
          let bin = ""
          for (const b of bytes) bin += String.fromCharCode(b)
          out.push(btoa(bin))
        }
        return out
      })
      await page.getByTestId("attach-input").setInputFiles([
        { name: "m.png", mimeType: "image/png", buffer: Buffer.from(pngs[0], "base64") },
        { name: "n.png", mimeType: "image/png", buffer: Buffer.from(pngs[1], "base64") },
      ])
      const chips = page.getByTestId("composer-upload")
      await expect(chips).toHaveCount(2)
      await expect(chips.getByRole("progressbar")).toHaveCount(0)
      const chip = chips.first()

      // A tap on the thumbnail opens the photo full screen.
      await chip.getByTestId("composer-upload-preview").tap()
      const preview = page.getByTestId("mobile-image-preview")
      await expect(preview).toBeVisible()
      await expect(preview.getByTestId("mobile-preview-position")).toHaveText("1 / 2")
      await expect(preview.getByTestId("mobile-preview-image")).toHaveAttribute("alt", "m.png")

      // Swipe left to the next photo, then right back to the first.
      const stage = preview.getByTestId("mobile-preview-stage")
      const next = await touchDrag(stage)
      await next.down()
      await next.move(-next.box.width * 0.4, 0, 8)
      await page.waitForTimeout(150)
      await next.up()
      await expect(preview.getByTestId("mobile-preview-position")).toHaveText("2 / 2")
      await expect(preview.getByTestId("mobile-preview-image")).toHaveAttribute("alt", "n.png")
      const prev = await touchDrag(stage, 8)
      await prev.down()
      await prev.move(prev.box.width * 0.4, 0, 8)
      await page.waitForTimeout(150)
      await prev.up()
      await expect(preview.getByTestId("mobile-preview-position")).toHaveText("1 / 2")
      await expect(preview.getByTestId("mobile-preview-image")).toHaveJSProperty("complete", true)

      // Crop it square and go back to the preview.
      await preview.getByTestId("mobile-preview-crop").tap()
      await expect(preview.getByTestId("image-edit-crop")).toBeVisible()
      await preview.getByTestId("image-edit-ratio-1:1").tap()
      await preview.getByTestId("mobile-preview-crop-done").tap()
      await expect(preview.getByTestId("image-edit-crop")).toHaveCount(0)
      await expect(preview).toContainText("Edited")
      await preview.getByTestId("mobile-preview-close").tap()
      await expect(preview).toHaveCount(0)

      await expect(chip).toContainText("Edited")
      await expect(chips.nth(1)).not.toContainText("Edited")
      await expect(chips.getByRole("progressbar")).toHaveCount(0)
      await page.getByTestId("send-button").tap()
      await expect(page.getByTestId("composer-upload")).toHaveCount(0)
      const tiles = page.getByTestId("text-message").getByTestId("attachment-image")
      await expect(tiles).toHaveCount(2)
      // A grid of two shows square tiles anyway: check the sent image itself.
      const img = tiles.first().locator("img")
      await expect(img).toHaveJSProperty("complete", true)
      const [w, h] = await img.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight])
      expect(w).toBe(h)
    } finally {
      await deleteRoom(request, room.id, admin.token)
    }
  })
})
