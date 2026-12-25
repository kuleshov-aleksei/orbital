import { expect, test } from "@playwright/test"
import { TEST_PASSWORD, ensureUser, loginViaUi } from "./_helpers"
import { E2E_SUPERADMIN_KEY } from "./_superadmin"

const BACKEND_URL = "http://127.0.0.1:8080"

test.describe("superadmin console", () => {
  test("opens with the key only, and appoints a moderator", async ({ page, request, browser }) => {
    const suffix = Date.now().toString(36)
    const member = await ensureUser(request, {
      email: `member-${suffix}@orbital-e2e.test`,
      nickname: `Member${suffix}`,
    })
    expect(member.role).toBe("user")

    // No account signed in: a wrong key is refused, the right one unlocks.
    await page.goto("/superadmin")
    await page.getByTestId("superadmin-key").fill("wrong")
    await page.getByTestId("superadmin-submit").click()
    await expect(page.getByTestId("superadmin-error")).toHaveText("This key is not right.")
    await page.getByTestId("superadmin-key").fill(E2E_SUPERADMIN_KEY)
    await page.getByTestId("superadmin-submit").click()
    await expect(page.getByText(member.nickname, { exact: true })).toBeVisible()

    await page.getByTestId("admin-tab-roles").click()
    await page.getByTestId("role-item-Moderator").click()
    await page.getByTestId("role-add-member").selectOption({ label: member.nickname })
    await page.getByRole("button", { name: "Add", exact: true }).click()
    await expect(page.getByRole("listitem").filter({ hasText: member.nickname })).toBeVisible()

    // The key survives a reload of this tab, until the console is locked.
    await page.reload()
    await expect(page.getByTestId("roles-admin")).toBeVisible()
    await page.getByTestId("superadmin-lock").click()
    await expect(page.getByTestId("superadmin-unlock")).toBeVisible()
    await page.reload()
    await expect(page.getByTestId("superadmin-unlock")).toBeVisible()

    // The moderator gets the role-based sections and nothing of the instance.
    const ctx = await browser.newContext()
    const theirs = await ctx.newPage()
    await loginViaUi(theirs, member.email, TEST_PASSWORD)
    await theirs.goto("/admin")
    await expect(theirs.getByTestId("admin-tab-roles")).toBeVisible()
    await expect(theirs.locator("[data-testid^=admin-tab-]")).toHaveText([
      "Roles",
      "Audio",
      "Soundboard",
      "Emojis",
      "Themes",
    ])
    const refused = await request.get(`${BACKEND_URL}/api/superadmin/users`, {
      headers: { Authorization: `Bearer ${member.token}` },
    })
    expect(refused.status()).toBe(401)
    await ctx.close()
  })
})
