import { test, expect } from "@playwright/test"
import type { APIRequestContext, Page } from "@playwright/test"
import { ADMIN_EMAIL, deleteRoom, ensureAdmin, loginMobile, longPress } from "./_helpers"

const BACKEND_URL = "http://127.0.0.1:8080"

async function createTextRoom(request: APIRequestContext, token: string) {
  const name = `e2e-compose-${Date.now().toString(36)}`
  const res = await request.post(`${BACKEND_URL}/api/rooms`, {
    data: { name, type: "text", max_users: 10 },
    headers: { Authorization: `Bearer ${token}` },
  })
  expect(res.ok(), await res.text()).toBeTruthy()
  return { name, room: (await res.json()) as { id: string } }
}

async function openChannel(page: Page, name: string) {
  await loginMobile(page, ADMIN_EMAIL)
  await page.locator(".room-card:visible").filter({ hasText: name }).click()
  await expect(page.getByTestId("text-channel-view")).toBeVisible()
}

test.describe("mobile composer", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test.beforeEach(async ({ request }) => {
    const health = await (await request.get(`${BACKEND_URL}/api/health`)).text()
    test.skip(!health.includes('"text_channels":"ok"'), "text channels are off (make meili-up)")
  })

  test("long-press Send posts a community post", async ({ page, request }) => {
    const admin = await ensureAdmin(request)
    const { name, room } = await createTextRoom(request, admin.token)
    try {
      await openChannel(page, name)
      // The behaviour toggles live in the long-press menu on mobile.
      await expect(page.getByTestId("community-toggle")).toHaveCount(0)

      const composer = page.getByTestId("text-composer")
      await composer.fill("Plan: pizza")
      await longPress(page.getByTestId("send-button"))
      await page.getByTestId("send-community").click()

      const post = page.getByTestId("text-message").filter({ hasText: "Plan: pizza" })
      await expect(post.getByTestId("community-label")).toBeVisible()
      await expect(composer).toHaveValue("")
    } finally {
      await deleteRoom(request, room.id, admin.token)
    }
  })

  test("edits a message in the composer", async ({ page, request }) => {
    const admin = await ensureAdmin(request)
    const { name, room } = await createTextRoom(request, admin.token)
    try {
      await openChannel(page, name)
      const composer = page.getByTestId("text-composer")
      await composer.fill("first version")
      await page.getByTestId("send-button").click()
      const item = page.getByTestId("text-message").filter({ hasText: "first version" })
      await expect(item).toBeVisible()

      // A half-written draft waits while the message is edited.
      await composer.fill("unsent draft")
      await longPress(item.getByText("first version"))
      await page.getByTestId("sheet-edit").click()

      await expect(page.getByTestId("edit-bar")).toBeVisible()
      await expect(composer).toHaveValue("first version")
      await expect(page.getByTestId("edit-message-input")).toHaveCount(0)

      // ✕ cancels and brings the draft back.
      await page.getByTestId("cancel-edit").click()
      await expect(page.getByTestId("edit-bar")).toHaveCount(0)
      await expect(composer).toHaveValue("unsent draft")

      // ✓ saves.
      await longPress(item.getByText("first version"))
      await page.getByTestId("sheet-edit").click()
      await composer.fill("second version")
      await page.getByTestId("save-edit").click()
      await expect(page.getByTestId("text-message").filter({ hasText: "second version" })).toBeVisible()
      await expect(page.getByTestId("edit-bar")).toHaveCount(0)
      await expect(composer).toHaveValue("unsent draft")
    } finally {
      await deleteRoom(request, room.id, admin.token)
    }
  })
})
