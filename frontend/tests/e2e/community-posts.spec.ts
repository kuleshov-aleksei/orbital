import { test, expect, type APIRequestContext } from "@playwright/test"
import {
  ADMIN_EMAIL,
  ADMIN_NICKNAME,
  TEST_PASSWORD,
  deleteRoom,
  ensureAdmin,
  ensureUser,
  loginViaUi,
} from "./_helpers"

const BACKEND_URL = "http://127.0.0.1:8080"

// Community posts (docs/specs/CHAT_SYSTEM.md §7.19): the author grants edit
// access, both edit live at the same time, both show as authors, and a
// revoked editor is dropped from the session. Needs Meilisearch (make
// meili-up); skips without it.

async function skipWithoutTextChannels(request: APIRequestContext) {
  const health = await (await request.get(`${BACKEND_URL}/api/health`)).text()
  test.skip(!health.includes('"text_channels":"ok"'), "text channels are off (make meili-up)")
}

test("post, grant, co-edit live, show authors, revoke", async ({ page, browser, request }) => {
  await skipWithoutTextChannels(request)
  const admin = await ensureAdmin(request)
  const editor = await ensureUser(request, {
    email: "community-editor@orbital-e2e.test",
    nickname: "CommunityEditor",
  })
  const name = `e2e-community-${Date.now().toString(36)}`
  const res = await request.post(`${BACKEND_URL}/api/rooms`, {
    data: { name, type: "text", max_users: 10 },
    headers: { Authorization: `Bearer ${admin.token}` },
  })
  expect(res.ok(), await res.text()).toBeTruthy()
  const room = (await res.json()) as { id: string }
  const editorContext = await browser.newContext()

  try {
    await loginViaUi(page, ADMIN_EMAIL, TEST_PASSWORD)
    await page.locator(".room-card").filter({ hasText: name }).click()
    await expect(page.getByTestId("text-channel-view")).toBeVisible()

    // The toggle marks the next message as a community post.
    const toggle = page.getByTestId("community-toggle")
    await toggle.click()
    await expect(toggle).toHaveAttribute("aria-pressed", "true")
    await page.getByTestId("text-composer").fill("Plan: pizza")
    await page.getByTestId("text-composer").press("Enter")
    const post = page.getByTestId("text-message").filter({ hasText: "Plan: pizza" })
    await expect(post.getByTestId("community-label")).toBeVisible()
    await expect(toggle).toHaveAttribute("aria-pressed", "false")

    // Grant the other user.
    await post.hover()
    await post.getByTestId("community-editors").click()
    const modal = page.getByTestId("community-editors-modal")
    await modal.getByTestId("community-editors-search").fill(editor.nickname)
    await modal.getByTestId("community-editor-user").first().check()
    await modal.getByTestId("community-editors-save").click()
    await expect(modal).toHaveCount(0)

    // The editor sees Edit and both open the live editor.
    const editorPage = await editorContext.newPage()
    await loginViaUi(editorPage, editor.email, editor.password)
    await editorPage.locator(".room-card").filter({ hasText: name }).click()
    const theirPost = editorPage.getByTestId("text-message").filter({ hasText: "Plan: pizza" })
    await theirPost.hover()
    await theirPost.getByTestId("edit-message").click()
    const theirInput = editorPage.getByTestId("community-editor-input")
    await expect(theirInput).toHaveValue("Plan: pizza")

    await post.hover()
    await post.getByTestId("edit-message").click()
    const myInput = page.getByTestId("community-editor-input")
    await expect(myInput).toHaveValue("Plan: pizza")
    await expect(page.getByTestId("community-editing-now")).toContainText(editor.nickname)

    // Type at both ends at the same time.
    await myInput.focus()
    await myInput.press("Home")
    await theirInput.focus()
    await theirInput.press("End")
    await Promise.all([
      myInput.pressSequentially("Friday ", { delay: 20 }),
      theirInput.pressSequentially(" and salad", { delay: 20 }),
    ])
    const merged = "Friday Plan: pizza and salad"
    await expect(myInput).toHaveValue(merged)
    await expect(theirInput).toHaveValue(merged)

    // Saved for everyone, with both authors.
    await page.getByTestId("community-editor-done").click()
    await expect(page.getByTestId("community-editor")).toHaveCount(0)
    const saved = page.getByTestId("text-message").filter({ hasText: merged })
    await expect(saved.getByTestId("community-authors")).toContainText(ADMIN_NICKNAME)
    await expect(saved.getByTestId("community-authors")).toContainText(editor.nickname)

    // Revoking closes the editor's session.
    await saved.hover()
    await saved.getByTestId("community-editors").click()
    await modal.getByTestId("community-editors-search").fill(editor.nickname)
    await modal.getByTestId("community-editor-user").first().uncheck()
    await modal.getByTestId("community-editors-save").click()
    await expect(editorPage.getByTestId("community-editor")).toHaveCount(0)
    const theirSaved = editorPage.getByTestId("text-message").filter({ hasText: merged })
    await theirSaved.hover()
    await expect(theirSaved.getByTestId("edit-message")).toHaveCount(0)

    // Done that can't save (over the limit) keeps the editor and the text.
    await saved.hover()
    await saved.getByTestId("edit-message").click()
    const input = page.getByTestId("community-editor-input")
    await expect(input).toHaveValue(merged)
    const tooLong = "x".repeat(8001)
    await input.fill(tooLong)
    await page.getByTestId("community-editor-done").click()
    await expect(page.getByTestId("community-editor-status")).toContainText("8000")
    await expect(input).toHaveValue(tooLong)
    // Leaving without saving is an explicit choice.
    await page.getByTestId("community-editor-discard").click()
    await expect(page.getByTestId("community-editor")).toHaveCount(0)
    await expect(saved).toContainText(merged)
  } finally {
    await editorContext.close()
    await deleteRoom(request, room.id, admin.token)
  }
})
