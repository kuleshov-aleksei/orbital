import { test, expect, type Page } from "@playwright/test"
import { ADMIN_EMAIL, TEST_PASSWORD, ensureAdmin, ensureUser, guestLogin, loginViaUi } from "./_helpers"

const BACKEND_URL = process.env.SEED_BACKEND_URL ?? "http://127.0.0.1:8080"

// Themes (docs/specs/THEMES.md): local editor + safety net, and the
// moderated gallery (submit → super admin approves → others use it).

async function openAppearance(page: Page) {
  await page.getByTitle("Settings").first().click()
  await page.getByRole("button", { name: "Appearance" }).first().click()
  await expect(page.getByTestId("theme-new")).toBeVisible()
}

const accentOf = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--orb-accent").trim())

test.describe("themes", () => {
  test("a theme with custom CSS must be kept; safe mode restores Default", async ({ page, request }) => {
    const suffix = Date.now().toString(36)
    const user = await ensureUser(request, { email: `theme-${suffix}@orbital-e2e.test`, nickname: `Themer${suffix}` })
    await loginViaUi(page, user.email, TEST_PASSWORD)
    await openAppearance(page)

    // On desktop the editor floats over the app: settings closes and the
    // preview shows on the app itself, before anything is saved.
    await page.getByTestId("theme-new").click()
    await expect(page.getByTestId("user-settings")).toHaveCount(0)
    await expect(page.getByTestId("theme-editor-panel")).toBeVisible()
    await page.getByTestId("theme-editor-name").fill("E2E Rose")
    await page.getByTestId("theme-token-accent").locator('input[type="text"]').fill("#e11d48")
    await expect.poll(() => accentOf(page)).toBe("#e11d48")
    await page.getByTestId("theme-editor-css").fill(".orb-header { letter-spacing: 0.02em; }")
    await page.getByTestId("theme-editor-apply").click()

    // Not kept: back to Default, and nothing was saved as active.
    await expect(page.getByTestId("theme-keep-dialog")).toBeVisible()
    await page.getByTestId("theme-keep-revert").click()
    await expect(page.getByTestId("theme-keep-dialog")).toHaveCount(0)
    expect(await accentOf(page)).toBe("#4f46e5")

    // Kept: applied and saved.
    await page.getByTestId("theme-editor-apply").click()
    await page.getByTestId("theme-keep-confirm").click()
    expect(await accentOf(page)).toBe("#e11d48")
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("orbital_theme_v2")!).active.kind)
    expect(saved).toBe("draft")

    // Escape hatch.
    await page.keyboard.press("Control+Shift+Alt+X")
    expect(await accentOf(page)).toBe("#4f46e5")
    expect(await page.evaluate(() => document.getElementById("orb-theme-css")?.textContent ?? "")).toBe("")
  })

  test("colors in pasted CSS can be moved to the fields", async ({ page, request }) => {
    const suffix = Date.now().toString(36)
    const user = await ensureUser(request, { email: `paste-${suffix}@orbital-e2e.test`, nickname: `Paste${suffix}` })
    await loginViaUi(page, user.email, TEST_PASSWORD)
    await openAppearance(page)
    await page.getByTestId("theme-new").click()
    await expect(page.getByTestId("theme-agent-prompt-text")).toContainText("--orb-bg-primary")
    await expect(page.getByTestId("theme-agent-copy")).toBeVisible()

    const css = page.getByTestId("theme-editor-css")
    const rule = ".orb-header { letter-spacing: 0.02em; }"
    await css.fill(`:root {\n  color-scheme: dark;\n  --orb-accent: #e11d48;\n}\n${rule}`)
    await expect.poll(() => accentOf(page)).toBe("#e11d48")
    await page.getByTestId("theme-editor-move-colors").click()
    await expect(page.getByTestId("theme-editor-css-colors")).toHaveCount(0)
    await expect(css).toHaveValue(rule)
    await expect(page.getByTestId("theme-token-accent").locator('input[type="text"]')).toHaveValue("#e11d48")
    expect(await accentOf(page)).toBe("#e11d48")
  })

  test("closing the editor with unsaved changes asks to save them", async ({ page, request }) => {
    const suffix = Date.now().toString(36)
    const user = await ensureUser(request, { email: `unsaved-${suffix}@orbital-e2e.test`, nickname: `Unsaved${suffix}` })
    await loginViaUi(page, user.email, TEST_PASSWORD)
    await openAppearance(page)
    await page.getByTestId("theme-new").click()
    const dialog = page.getByTestId("theme-unsaved-dialog")

    // Back to the list: asked; "Keep editing" stays in the editor.
    await page.getByTestId("theme-editor-name").fill("Unsaved One")
    await page.getByTestId("theme-editor-back").click()
    await expect(dialog).toBeVisible()
    await page.getByTestId("theme-unsaved-cancel").click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByTestId("theme-editor")).toBeVisible()

    // Closing the panel: asked too; Save keeps the change and closes.
    await page.getByTestId("theme-editor-panel-close").click()
    await expect(dialog).toBeVisible()
    await page.getByTestId("theme-unsaved-save").click()
    await expect(page.getByTestId("theme-editor-panel")).toHaveCount(0)
    const names = await page.evaluate(() =>
      (JSON.parse(localStorage.getItem("orbital_theme_v2")!).drafts as { theme: { name: string } }[]).map((d) => d.theme.name),
    )
    expect(names).toContain("Unsaved One")

    // Close without saving drops the edit.
    await openAppearance(page)
    await page.locator('[data-testid^="my-theme-edit-"]').first().click()
    await page.getByTestId("theme-editor-name").fill("Never saved")
    await page.keyboard.press("Escape")
    await page.getByTestId("theme-unsaved-discard").click()
    await expect(page.getByTestId("theme-editor")).toHaveCount(0)
    const after = await page.evaluate(() => localStorage.getItem("orbital_theme_v2")!)
    expect(after).not.toContain("Never saved")
  })

  test("the floating editor can be dragged and collapsed, and stays on screen", async ({ page, request }) => {
    const suffix = Date.now().toString(36)
    const user = await ensureUser(request, { email: `drag-${suffix}@orbital-e2e.test`, nickname: `Drag${suffix}` })
    await loginViaUi(page, user.email, TEST_PASSWORD)
    await openAppearance(page)
    await page.getByTestId("theme-new").click()
    const panel = page.getByTestId("theme-editor-panel")
    const handle = page.getByTestId("theme-editor-panel-handle")
    await expect(panel).toBeVisible()

    const dragBy = async (dx: number, dy: number) => {
      const box = (await handle.boundingBox())!
      await page.mouse.move(box.x + 40, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + 40 + dx / 2, box.y + box.height / 2 + dy / 2)
      await page.mouse.move(box.x + 40 + dx, box.y + box.height / 2 + dy)
      await page.mouse.up()
    }

    const start = (await panel.boundingBox())!
    await dragBy(-300, -40)
    const moved = (await panel.boundingBox())!
    expect(Math.round(moved.x - start.x)).toBe(-300)
    expect(Math.round(moved.y - start.y)).toBe(-40)

    // Far past the edge: clamped inside the window.
    await dragBy(5000, 5000)
    const viewport = page.viewportSize()!
    const clamped = (await panel.boundingBox())!
    expect(clamped.x + clamped.width).toBeLessThanOrEqual(viewport.width + 1)
    expect(clamped.y + clamped.height).toBeLessThanOrEqual(viewport.height + 1)

    // Collapsing keeps the edit; expanding brings it back.
    await page.getByTestId("theme-editor-name").fill("Still here")
    await page.getByTestId("theme-editor-panel-collapse").click()
    await expect(page.getByTestId("theme-editor-name")).toBeHidden()
    await page.getByTestId("theme-editor-panel-collapse").click()
    await expect(page.getByTestId("theme-editor-name")).toHaveValue("Still here")
    const expanded = (await panel.boundingBox())!
    expect(expanded.y + expanded.height).toBeLessThanOrEqual(viewport.height + 1)
  })

  test("submitted themes appear in the gallery after the owner approves them", async ({ page, request, browser }) => {
    const admin = await ensureAdmin(request)
    const suffix = Date.now().toString(36)
    const author = await ensureUser(request, { email: `author-${suffix}@orbital-e2e.test`, nickname: `Author${suffix}` })
    const name = `Gallery ${suffix}`

    const submitted = await request.post(`${BACKEND_URL}/api/themes`, {
      headers: { Authorization: `Bearer ${author.token}` },
      data: {
        definition: {
          schema: 1,
          name,
          base: "dark",
          tokens: { accent: "#16a34a" },
          css: ".orb-header { outline: 1px solid var(--orb-accent); }",
        },
      },
    })
    expect(submitted.status()).toBe(200)
    const theme = (await submitted.json()) as { id: string }

    // Not public before review.
    const before = await request.get(`${BACKEND_URL}/api/themes/${theme.id}`, { headers: { Authorization: `Bearer ${admin.token}` } })
    expect(before.status()).toBe(200) // the owner of the server may look
    const gallery = await request.get(`${BACKEND_URL}/api/themes?sort=new`, { headers: { Authorization: `Bearer ${author.token}` } })
    expect(JSON.stringify(await gallery.json())).not.toContain(name)

    // The super admin approves it in the admin panel.
    await loginViaUi(page, ADMIN_EMAIL, TEST_PASSWORD)
    await page.goto("/admin")
    await page.getByRole("button", { name: "Themes" }).click()
    // The review report lists the whole new theme in one text.
    await expect(page.getByTestId(`theme-review-summary-${theme.id}`)).toHaveText(
      "New theme: 1 color, custom CSS 1 line",
    )
    const report = page.getByTestId(`theme-review-report-${theme.id}`)
    await expect(report).toHaveValue(/- Kind: new theme/)
    await expect(report).toHaveValue(/\+ accent: #16a34a/)
    await expect(report).toHaveValue(/\+\.orb-header \{ outline: 1px solid var\(--orb-accent\); \}/)
    await page.getByTestId(`theme-review-approve-${theme.id}`).click()
    await expect(page.getByTestId(`theme-review-${theme.id}`)).toHaveCount(0)

    // Another member finds it in the gallery and uses it.
    const viewer = await ensureUser(request, { email: `viewer-${suffix}@orbital-e2e.test`, nickname: `Viewer${suffix}` })
    const ctx = await browser.newContext()
    const other = await ctx.newPage()
    await loginViaUi(other, viewer.email, TEST_PASSWORD)
    await openAppearance(other)
    await other.getByTestId(`gallery-theme-use-${theme.id}`).click()
    await expect.poll(() => accentOf(other)).toBe("#16a34a")
    await ctx.close()
  })

  test("guests cannot submit themes", async ({ request }) => {
    const { token } = await guestLogin(request)
    const res = await request.post(`${BACKEND_URL}/api/themes`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { definition: { schema: 1, name: "Nope", tokens: {} } },
    })
    expect(res.status()).toBe(403)
  })
})
