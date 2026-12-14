import { test, expect } from "@playwright/test"
import { ADMIN_EMAIL, TEST_PASSWORD, ensureAdmin } from "./_helpers"

async function login(page: import("@playwright/test").Page) {
  await page.goto("/")
  await page.locator("#login").fill(ADMIN_EMAIL)
  await page.locator("#password").fill(TEST_PASSWORD)
  await page.locator('form button[type="submit"]').click()
}

test.describe("user settings (desktop)", () => {
  test("opens full screen, closes with Escape", async ({ page, request }) => {
    await ensureAdmin(request)
    await login(page)

    await page.getByTitle("Settings").click()
    const settings = page.getByTestId("user-settings")
    await expect(settings).toBeVisible()
    await expect(settings.getByRole("heading", { level: 1, name: "Profile" })).toBeVisible()

    await page.keyboard.press("Escape")
    await expect(settings).toHaveCount(0)
  })

  test("search jumps to the setting", async ({ page, request }) => {
    await ensureAdmin(request)
    await login(page)

    await page.getByTitle("Settings").click()
    await page.getByTestId("settings-search").fill("noise")
    await expect(page.getByTestId("settings-search-results")).toBeVisible()
    await page.getByTestId("settings-search-result").filter({ hasText: "Noise suppression" }).click()

    await expect(page.getByRole("heading", { level: 1, name: "Voice & Video" })).toBeVisible()
    await expect(page.locator('[data-settings-section="processing"]')).toBeInViewport()

    // First Escape after a search goes to the page, not out of settings.
    await page.getByTestId("settings-search").fill("theme")
    await page.keyboard.press("Escape")
    await expect(page.getByTestId("settings-search-results")).toHaveCount(0)
    await expect(page.getByTestId("user-settings")).toBeVisible()
  })

  test("reopens on the last page and deep-links the web app page", async ({ page, request }) => {
    await ensureAdmin(request)
    await login(page)

    await page.getByTitle("Settings").click()
    await page.getByTestId("settings-tab-webapp").click()
    await expect(page.getByTestId("web-app-settings")).toBeVisible()
    await page.getByTestId("settings-close").click()

    await page.getByTitle("Settings").click()
    await expect(page.getByTestId("web-app-settings")).toBeVisible()
  })
})

test.describe("user settings (mobile)", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test("list, drill into a page, back, close", async ({ page, request }) => {
    await ensureAdmin(request)
    await login(page)

    await page.locator('.mobile-user-control-panel button[title="Settings"]').click()
    const settings = page.getByTestId("user-settings")
    await expect(settings.getByRole("heading", { level: 1, name: "Settings", exact: true })).toBeVisible()

    await page.getByRole("button", { name: "Profile" }).click()
    await expect(page.getByTestId("profile-avatar-button")).toBeAttached()

    await page.keyboard.press("Escape")
    await expect(settings.getByRole("heading", { level: 1, name: "Settings", exact: true })).toBeVisible()
    await expect(page.getByTestId("profile-avatar-button")).toHaveCount(0)

    await page.keyboard.press("Escape")
    await expect(settings).toHaveCount(0)
  })
})
