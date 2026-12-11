import { test, expect, type APIRequestContext } from "@playwright/test"
import { TEST_PASSWORD, ensureAdmin, ensureUser, loginViaUi } from "./_helpers"

const BACKEND_URL = "http://127.0.0.1:8080"

// Direct messages (docs/specs/CHAT_SYSTEM.md §7.21). Text chat needs
// Meilisearch (make meili-up); the test skips without it.

async function skipWithoutTextChannels(request: APIRequestContext) {
  const health = await (await request.get(`${BACKEND_URL}/api/health`)).text()
  test.skip(!health.includes('"text_channels":"ok"'), "text channels are off (make meili-up)")
}

test("start a DM from a profile, reply, unread badge, block", async ({
  page,
  browser,
  request,
}) => {
  await skipWithoutTextChannels(request)
  await ensureAdmin(request) // the first account is the owner; keep it out of the DM
  const alice = await ensureUser(request, { email: "dm-alice@orbital-e2e.test", nickname: "DmAlice" })
  const bob = await ensureUser(request, { email: "dm-bob@orbital-e2e.test", nickname: "DmBob" })
  const bobContext = await browser.newContext()
  const bobPage = await bobContext.newPage()
  try {
    await loginViaUi(page, alice.email, TEST_PASSWORD)
    await loginViaUi(bobPage, bob.email, TEST_PASSWORD)

    // Alice opens Bob's profile and picks "Message".
    await page.getByTestId(`user-card-${bob.id}`).click()
    await page.getByTestId("user-profile-popover").getByTestId("profile-message").click()
    await expect(page.getByTestId("text-channel-view")).toBeVisible()
    await expect(page.getByTestId("text-channel-title")).toHaveText("DmBob")
    await expect(page.getByTestId("sidebar-home-dms")).toHaveAttribute("aria-selected", "true")

    const text = `psst ${Date.now().toString(36)}`
    await page.getByTestId("text-composer").fill(text)
    await page.getByTestId("text-composer").press("Enter")
    await expect(page.getByTestId("text-message").filter({ hasText: text })).toBeVisible()

    // Bob sees an unread DM without opening anything, then reads and replies.
    await expect(bobPage.getByTestId("sidebar-dms-unread")).toBeVisible()
    await bobPage.getByTestId("sidebar-home-dms").click()
    await expect(bobPage.getByTestId(`dm-unread-${alice.id}`)).toBeVisible()
    await bobPage.getByTestId(`dm-item-${alice.id}`).click()
    await expect(bobPage.getByTestId("text-channel-title")).toHaveText("DmAlice")
    await expect(bobPage.getByTestId("text-message").filter({ hasText: text })).toBeVisible()
    await bobPage.getByTestId("text-composer").fill("hi back")
    await bobPage.getByTestId("text-composer").press("Enter")
    await expect(page.getByTestId("text-message").filter({ hasText: "hi back" })).toBeVisible()

    // Avatars and names in a channel open the same profile card as the users sidebar.
    const popover = page.getByTestId("user-profile-popover")
    const bobMessage = page.getByTestId("text-message").filter({ hasText: "hi back" })
    await bobMessage.getByTestId("message-avatar").click()
    await expect(popover).toBeVisible()
    await expect(popover).toContainText("DmBob")
    await page.keyboard.press("Escape")
    await expect(popover).toHaveCount(0)
    await bobMessage.getByTestId("message-sender").click()
    await expect(popover).toContainText("DmBob")
    await page.getByTestId("text-composer").click()
    await expect(popover).toHaveCount(0)

    // The DM never shows up among the channels.
    await page.getByTestId("sidebar-home-server").click()
    await expect(page.locator(".room-card").filter({ hasText: "DmBob" })).toHaveCount(0)

    // Bob blocks Alice: her composer goes read-only with a reason, live.
    await bobPage.getByTestId("dm-block-button").click()
    await expect(bobPage.getByTestId("dm-cannot-send")).toContainText("blocked")
    await page.getByTestId("sidebar-home-dms").click()
    await page.getByTestId(`dm-item-${bob.id}`).click()
    await expect(page.getByTestId("dm-cannot-send")).toBeVisible()
    await bobPage.getByTestId("dm-block-button").click()
    await expect(page.getByTestId("dm-cannot-send")).toHaveCount(0)
  } finally {
    await bobContext.close()
  }
})
